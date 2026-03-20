/**
 * logger.ts
 * 日志工具
 */

export interface ILogger {
  debug(message: string, ...args: any[]): void;
  info(message: string, ...args: any[]): void;
  warn(message: string, ...args: any[]): void;
  error(message: string, ...args: any[]): void;
}

export class ConsoleLogger implements ILogger {
  private prefix: string;

  constructor(prefix: string = 'DocMind') {
    this.prefix = prefix;
  }

  debug(message: string, ...args: any[]): void {
    console.debug(`[${this.prefix}] [DEBUG] ${message}`, ...args);
  }

  info(message: string, ...args: any[]): void {
    console.info(`[${this.prefix}] [INFO] ${message}`, ...args);
  }

  warn(message: string, ...args: any[]): void {
    console.warn(`[${this.prefix}] [WARN] ${message}`, ...args);
  }

  error(message: string, ...args: any[]): void {
    console.error(`[${this.prefix}] [ERROR] ${message}`, ...args);
  }
}

let defaultLogger: ILogger = new ConsoleLogger();

export function createDefaultLogger(prefix?: string): ILogger {
  return new ConsoleLogger(prefix);
}

export function setDefaultLogger(logger: ILogger): void {
  defaultLogger = logger;
}

export function getDefaultLogger(): ILogger {
  return defaultLogger;
}
