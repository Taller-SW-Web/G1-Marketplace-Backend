import { readF007SimulationOptions, startF007Simulation } from './f007-simulation';

async function main(): Promise<void> {
  const options = readF007SimulationOptions();
  const runtime = await startF007Simulation(options);
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    void runtime.close().then(() => process.exit(0)).catch(() => process.exit(1));
  };
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'unknown_startup_error';
    process.stderr.write(`${JSON.stringify({ event: 'qa_f007_simulation_start_failed', simulation: 'SIMULADA', error: message })}\n`);
    process.exitCode = 1;
  });
}
