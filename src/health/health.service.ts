import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ExternalModuleName, httpMetricsRegistry } from '../observability/http-metrics.registry';
import { PrismaService } from '../prisma/prisma.service';

export interface DependencyCheckStatus {
  configured: boolean;
  reachable: boolean;
  status: 'UP' | 'DOWN' | 'NOT_CONFIGURED';
  httpStatus: number | null;
  latencyMs: number | null;
}

export interface ReadinessResult {
  httpStatus: number;
  body: {
    status: 'UP' | 'DEGRADED' | 'DOWN';
    service: string;
    environment: string;
    database: { connected: boolean };
    dependencies?: {
      g5: DependencyCheckStatus;
      g6: DependencyCheckStatus;
      g7: DependencyCheckStatus;
    };
    timestamp: string;
  };
}

export interface ReadinessOptions {
  includeDependencies?: boolean;
  fetchImpl?: typeof fetch;
}

const DEFAULT_DEPENDENCY_TIMEOUT_MS = 2500;

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private buildDependencyTarget(rawUrl: string | undefined, pathSuffix: string): URL | null {
    const trimmed = rawUrl?.trim();
    if (!trimmed) return null;
    try {
      const base = new URL(trimmed);
      if (base.protocol !== 'http:' && base.protocol !== 'https:') return null;
      if (!pathSuffix) return base;
      const normalizedBase = trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
      return new URL(pathSuffix.replace(/^\//, ''), normalizedBase);
    } catch {
      return null;
    }
  }

  private async probeDependency(
    name: 'g5' | 'g6' | 'g7',
    target: URL | null,
    fetchImpl: typeof fetch,
    headers: Record<string, string> = {},
  ): Promise<DependencyCheckStatus> {
    if (!target) {
      return {
        configured: false,
        reachable: false,
        status: 'NOT_CONFIGURED',
        httpStatus: null,
        latencyMs: null,
      };
    }

    const timeoutRaw = Number(this.config.get<string>('READY_DEPENDENCY_TIMEOUT_MS'));
    const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw > 0
      ? Math.min(timeoutRaw, 5000)
      : DEFAULT_DEPENDENCY_TIMEOUT_MS;
    const startedAt = Date.now();

    try {
      const response = await fetchImpl(target, {
        method: 'GET',
        headers: { Accept: 'application/json', ...headers },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      await response.body?.cancel?.().catch(() => {});
      const latencyMs = Date.now() - startedAt;
      const reachable = response.ok;
      httpMetricsRegistry.recordExternalCall(
        name.toUpperCase() as ExternalModuleName,
        response.status,
        latencyMs,
      );
      return {
        configured: true,
        reachable,
        status: reachable ? 'UP' : 'DOWN',
        httpStatus: response.status,
        latencyMs,
      };
    } catch {
      const latencyMs = Date.now() - startedAt;
      httpMetricsRegistry.recordExternalCall(
        name.toUpperCase() as ExternalModuleName,
        null,
        latencyMs,
      );
      this.logger.warn(`Readiness dependency check failed: ${name}`);
      return {
        configured: true,
        reachable: false,
        status: 'DOWN',
        httpStatus: null,
        latencyMs,
      };
    }
  }

  private async checkExternalDependencies(fetchImpl: typeof fetch) {
    const g5Target = this.buildDependencyTarget(
      this.config.get<string>('VENTAS_BASE_URL'),
      'health',
    );
    const g6Target = this.buildDependencyTarget(
      this.config.get<string>('PRODUCTOS_BASE_URL'),
      'health',
    );
    const g7JwksUrl = this.config.get<string>('AUTH_JWKS_URL')?.trim();
    const g7ApiBase = this.buildDependencyTarget(this.config.get<string>('G7_API_URL'), '');
    const g7Target = g7JwksUrl
      ? this.buildDependencyTarget(g7JwksUrl, '')
      : this.buildDependencyTarget(
          this.config.get<string>('G7_API_URL'),
          'auth/.well-known/jwks.json',
        );
    const g7ApiKey = this.config.get<string>('G7_APIM_SUBSCRIPTION_KEY')?.trim();
    const sendG7ApimKey = Boolean(
      g7ApiKey &&
      g7Target &&
      g7ApiBase &&
      g7Target.protocol === 'https:' &&
      g7Target.origin === g7ApiBase.origin,
    );
    const g7Headers: Record<string, string> = sendG7ApimKey
      ? { 'Ocp-Apim-Subscription-Key': g7ApiKey as string }
      : {};

    const [g5, g6, g7] = await Promise.all([
      this.probeDependency('g5', g5Target, fetchImpl),
      this.probeDependency('g6', g6Target, fetchImpl),
      this.probeDependency('g7', g7Target, fetchImpl, g7Headers),
    ]);
    return { g5, g6, g7 };
  }

  async checkReadiness(options: ReadinessOptions = {}): Promise<ReadinessResult> {
    const environment = this.config.get<string>('NODE_ENV', 'development');
    let databaseConnected = false;

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      databaseConnected = true;
    } catch {
      // Keep DB details out of the public health response.
      this.logger.warn('Readiness check failed: database unavailable');
    }

    if (!options.includeDependencies) {
      return {
        httpStatus: databaseConnected ? 200 : 503,
        body: {
          status: databaseConnected ? 'UP' : 'DOWN',
          service: 'g1-marketplace-backend',
          environment,
          database: { connected: databaseConnected },
          timestamp: new Date().toISOString(),
        },
      };
    }

    const dependencies = await this.checkExternalDependencies(options.fetchImpl ?? fetch);
    const anyConfiguredDown = Object.values(dependencies).some(
      (dep) => dep.configured && !dep.reachable,
    );
    const status = !databaseConnected ? 'DOWN' : anyConfiguredDown ? 'DEGRADED' : 'UP';
    const httpStatus = status === 'UP' ? 200 : 503;

    return {
      httpStatus,
      body: {
        status,
        service: 'g1-marketplace-backend',
        environment,
        database: { connected: databaseConnected },
        dependencies,
        timestamp: new Date().toISOString(),
      },
    };
  }
}
