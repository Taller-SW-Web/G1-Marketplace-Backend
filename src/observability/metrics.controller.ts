import { Controller, Get, Header, Headers, Query, Res } from '@nestjs/common';
import { httpMetricsRegistry } from './http-metrics.registry';

interface MetricsResponse {
  setHeader(name: string, value: string): unknown;
  send(body: unknown): unknown;
}

@Controller()
export class MetricsController {
  @Get('metrics')
  @Header('Cache-Control', 'no-store')
  getMetrics(
    @Query('format') format: string | undefined,
    @Headers('accept') accept: string | undefined,
    @Res() response: MetricsResponse,
  ): void {
    const wantsPrometheus =
      format?.toLowerCase() === 'prometheus' ||
      (typeof accept === 'string' && accept.includes('text/plain') && !accept.includes('application/json'));

    if (wantsPrometheus) {
      response.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
      response.send(httpMetricsRegistry.toPrometheusText());
      return;
    }

    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.send(httpMetricsRegistry.snapshot());
  }
}
