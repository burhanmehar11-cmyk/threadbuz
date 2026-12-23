import type { ServerEvent } from '@threadbuz/contracts';
import type { FastifyBaseLogger } from 'fastify';

/**
 * Notes that something real happened, after its transaction. One line in this server's own log, without a trace of who
 * or where. The public pages can't send these, so what a visitor does in the demo is never counted as one.
 */
export const reportOutcome = (log: FastifyBaseLogger, event: ServerEvent): void => log.info({ outcome: event.name }, 'outcome');
