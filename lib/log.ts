/**
 * Tiny structured logger.
 *
 * One JSON object per line on stderr (so it doesn't pollute streamed
 * responses on stdout). Serializable into any log aggregator without
 * a parser plugin. Replaces ad-hoc `console.error` calls in the API
 * routes and the agent loop.
 *
 * Deliberately minimal: no transports, no async sinks, no log levels
 * beyond info/warn/error. A take-home isn't the place for log4j.
 */

type Level = "info" | "warn" | "error";

interface LogContext {
  [key: string]: unknown;
}

function emit(level: Level, event: string, context?: LogContext): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...context,
  });
  // stderr keeps streamed response bodies on stdout clean.
  process.stderr.write(line + "\n");
}

export const log = {
  info(event: string, context?: LogContext): void {
    emit("info", event, context);
  },
  warn(event: string, context?: LogContext): void {
    emit("warn", event, context);
  },
  error(event: string, context?: LogContext): void {
    emit("error", event, context);
  },
};
