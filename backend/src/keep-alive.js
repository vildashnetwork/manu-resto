import cron from 'node-cron';

const PING_SCHEDULE = '*/10 * * * *';
const DEFAULT_HEALTH_URL = 'https://manuapi.vildashnetwork.com/api/health';
let keepAliveTask = null;

export function startKeepAlive() {
  if (process.env.KEEP_ALIVE_ENABLED === 'false') return null;
  if (process.env.RENDER !== 'true' && process.env.KEEP_ALIVE_ENABLED !== 'true') return null;
  if (keepAliveTask) return keepAliveTask;

  const healthUrl = process.env.KEEP_ALIVE_URL || DEFAULT_HEALTH_URL;
  keepAliveTask = cron.schedule(PING_SCHEDULE, async () => {
    try {
      const response = await fetch(healthUrl, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) {
        await response.body?.cancel();
        console.warn(`Render keep-alive ping failed (HTTP ${response.status}).`);
        return;
      }
      await response.arrayBuffer();
    } catch (error) {
      console.warn('Render keep-alive ping failed.', error);
    }
  });
  console.info('Render keep-alive scheduled every 10 minutes.');
  return keepAliveTask;
}
