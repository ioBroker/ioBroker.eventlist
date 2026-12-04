/**
 * The alarm journal: one record per alarm cycle.
 *
 * The event list is a history of moments, the message list is what stands right now - neither of
 * them answers "what happened last night". That is what a cycle is for: it begins when an alarm
 * comes, it collects what happened to it, and it is closed when the alarm has gone *and* somebody
 * has acknowledged it. An alarm that comes back afterwards starts a new cycle instead of overwriting
 * the old one, because two occurrences are two events in the plant, not one.
 *
 * Everything in here is pure, `main.ts` does the reading and writing of the state around it.
 */

import { DEFAULT_SEVERITY, type MessageLevel } from './levels';
import type { MessageTransition, PendingMessage } from './messages';

/**
 * Where a cycle stands.
 *
 * `ACTIVE` and `ACK` say that the condition is still true, `CLEARED` that it has gone but nobody has
 * acknowledged it yet, `CLOSED` that the cycle is over.
 */
export type CycleState = 'ACTIVE' | 'ACK' | 'CLEARED' | 'CLOSED';

/** One alarm cycle, from its coming until it is closed */
export interface AlarmCycle {
    /** `<message id>#<activatedAt>`, unique over the whole journal */
    id: string;
    /** Id of the message this cycle belongs to */
    messageId: string;
    /** The ioBroker state that raised it, the source of the concept */
    stateId?: string;
    alarmClass?: string;
    alarmName?: string;
    /** The most severe level the cycle reached */
    level: MessageLevel;
    /** The highest severity the cycle reached */
    severity: number;
    text: string;
    val?: ioBroker.StateValue;
    unit?: string;
    group?: string;
    state: CycleState;
    /** When the alarm came */
    activatedAt: number;
    /** When the operator acknowledged it */
    acknowledgedAt?: number;
    ackUser?: string;
    /** When the condition became false */
    clearedAt?: number;
    /** When the cycle was over: gone and acknowledged */
    closedAt?: number;
    /** How often the condition came back inside this cycle */
    count: number;
    /** It came and went so often that its transitions were not written any more */
    flapping?: boolean;
}

/** The severity of a message, also for one that only carries its level */
function severityOf(message: PendingMessage): number {
    return message.severity ?? DEFAULT_SEVERITY[message.level].normal;
}

/**
 * The open cycle of a message, if there is one.
 *
 * Only the newest one is looked at: older cycles of the same message are closed, and a closed cycle
 * is never touched again.
 *
 * @param journal the journal, oldest first
 * @param messageId id of the message
 */
export function findOpenCycle(journal: AlarmCycle[], messageId: string): AlarmCycle | undefined {
    for (let i = journal.length - 1; i >= 0; i--) {
        if (journal[i].messageId === messageId) {
            return journal[i].state === 'CLOSED' ? undefined : journal[i];
        }
    }
    return undefined;
}

/**
 * Start a cycle for a message that has just come
 *
 * @param message the message as it stands now
 * @param now the current time
 */
export function startCycle(message: PendingMessage, now: number): AlarmCycle {
    const cycle: AlarmCycle = {
        id: `${message.id}#${message.ts || now}`,
        messageId: message.id,
        level: message.level,
        severity: severityOf(message),
        text: message.text,
        state: 'ACTIVE',
        activatedAt: message.ts || now,
        count: message.count || 1,
    };

    // only what is really there, so the stored journal stays free of empty fields
    if (message.stateId !== undefined) {
        cycle.stateId = message.stateId;
    }
    if (message.alarmClass) {
        cycle.alarmClass = message.alarmClass;
    }
    if (message.alarmName) {
        cycle.alarmName = message.alarmName;
    }
    if (message.val !== undefined) {
        cycle.val = message.val;
    }
    if (message.unit) {
        cycle.unit = message.unit;
    }
    if (message.group) {
        cycle.group = message.group;
    }

    return cycle;
}

/**
 * Write what happened to a message into the journal.
 *
 * The rules of the concept, in order:
 *
 * - a coming message without an open cycle starts one, with an open one it counts a repetition,
 * - an acknowledgement is written down with its time and its user, but does not end the cycle,
 * - a going message is `CLEARED`, and only when it has left the list as well is the cycle `CLOSED`.
 *
 * @param journal the journal so far, oldest first
 * @param transition what happened
 * @param message the message as it looks after the transition
 * @param now the current time
 * @param stillPending whether the message is still in the message list
 */
export function applyToJournal(
    journal: AlarmCycle[],
    transition: MessageTransition,
    message: PendingMessage,
    now: number,
    stillPending: boolean,
): AlarmCycle[] {
    const result = [...journal];
    const open = findOpenCycle(result, message.id);
    const index = open ? result.indexOf(open) : -1;

    if (transition === 'came') {
        if (!open) {
            result.push(startCycle(message, now));
            return result;
        }

        // it came again inside the same cycle: the escalation of a ladder, or a contact that toggles
        const cycle: AlarmCycle = { ...open, count: message.count || open.count + 1 };
        const severity = severityOf(message);
        if (severity > cycle.severity) {
            cycle.level = message.level;
            cycle.severity = severity;
            cycle.alarmClass = message.alarmClass;
            cycle.alarmName = message.alarmName;
        }
        cycle.text = message.text;
        cycle.val = message.val;
        // it is active again, and an acknowledgement of the milder state does not cover it
        cycle.state = message.acked ? 'ACK' : 'ACTIVE';
        delete cycle.clearedAt;

        result[index] = cycle;
        return result;
    }

    if (!open) {
        // an acknowledgement or a going of something the journal never saw, e.g. after an update
        return result;
    }

    const cycle: AlarmCycle = { ...open };

    if (transition === 'ack') {
        cycle.acknowledgedAt = message.ackTs || now;
        if (message.ackUser) {
            cycle.ackUser = message.ackUser;
        }
        cycle.state = cycle.clearedAt ? 'CLEARED' : 'ACK';
    } else if (transition === 'gone') {
        cycle.clearedAt = message.goneTs || now;
        cycle.state = 'CLEARED';
        cycle.val = message.val;
    } else if (transition === 'flapping') {
        cycle.flapping = true;
    } else if (transition === 'settled') {
        delete cycle.flapping;
    }

    // gone and acknowledged: the message has left the list and the cycle is over
    if (!stillPending) {
        cycle.clearedAt = cycle.clearedAt ?? (message.goneTs || now);
        cycle.closedAt = now;
        cycle.state = 'CLOSED';
    }

    result[index] = cycle;
    return result;
}

/**
 * Cut the journal down to its length.
 *
 * The oldest cycles go first, but an open cycle is never thrown away - it is what the operator is
 * still working on.
 *
 * @param journal the journal, oldest first
 * @param max how many cycles are kept, 0 switches the journal off
 */
export function limitJournal(journal: AlarmCycle[], max: number): AlarmCycle[] {
    if (max <= 0) {
        return [];
    }
    if (journal.length <= max) {
        return journal;
    }

    const open = journal.filter(item => item.state !== 'CLOSED');
    const closed = journal.filter(item => item.state === 'CLOSED');
    const room = Math.max(0, max - open.length);

    // the newest closed cycles are the interesting ones, and the order of the journal stays the same.
    // `slice(-0)` would return everything, so no room means no closed cycle at all.
    const kept = new Set((room > 0 ? closed.slice(-room) : []).map(item => item.id));

    return journal.filter(item => item.state !== 'CLOSED' || kept.has(item.id));
}

/**
 * Read the journal out of the state `messages.journal`
 *
 * @param val the value of the state
 * @param onError called with the error text if it cannot be parsed
 */
export function parseJournal(val: unknown, onError?: (text: string) => void): AlarmCycle[] {
    if (!val) {
        return [];
    }
    if (Array.isArray(val)) {
        return val as AlarmCycle[];
    }
    if (typeof val === 'string') {
        try {
            const parsed: unknown = JSON.parse(val);
            return Array.isArray(parsed) ? (parsed as AlarmCycle[]) : [];
        } catch {
            onError?.(`Cannot parse the alarm journal: "${val}"`);
            return [];
        }
    }
    return [];
}

/** What the GUI filters the journal by */
export interface JournalFilter {
    /** Only cycles that were active after this time */
    from?: number;
    /** Only cycles that started before this time */
    to?: number;
    level?: MessageLevel;
    /** Substring of the state id */
    stateId?: string;
    /** Only the cycles that are not closed yet */
    openOnly?: boolean;
    /** Newest first, and at most this many */
    limit?: number;
}

/**
 * The part of the journal somebody asked for, newest first.
 *
 * @param journal the whole journal, oldest first
 * @param filter what is wanted
 */
export function queryJournal(journal: AlarmCycle[], filter: JournalFilter = {}): AlarmCycle[] {
    let result = journal.filter(item => {
        if (filter.from !== undefined && (item.closedAt ?? item.clearedAt ?? Date.now()) < filter.from) {
            return false;
        }
        if (filter.to !== undefined && item.activatedAt > filter.to) {
            return false;
        }
        if (filter.level && item.level !== filter.level) {
            return false;
        }
        if (filter.stateId && !(item.stateId || '').includes(filter.stateId)) {
            return false;
        }
        if (filter.openOnly && item.state === 'CLOSED') {
            return false;
        }
        return true;
    });

    result = [...result].reverse();

    return filter.limit && filter.limit > 0 ? result.slice(0, filter.limit) : result;
}

/**
 * The month a time belongs to, `2026-09`.
 *
 * The archive is written per month: a file that is opened once a month stays small enough to be
 * read in one go, and a year of alarms is twelve files and not one that nobody can open.
 *
 * @param ts time in milliseconds
 */
export function monthKey(ts: number): string {
    const date = new Date(ts);
    return `${date.getFullYear()}-${(date.getMonth() + 1).toString().padStart(2, '0')}`;
}

/**
 * Every month between two times, oldest first
 *
 * @param from start of the range
 * @param to end of the range
 */
export function monthsBetween(from: number, to: number): string[] {
    if (to < from) {
        return [];
    }

    const months: string[] = [];
    const cursor = new Date(from);
    cursor.setDate(1);
    cursor.setHours(0, 0, 0, 0);

    while (cursor.getTime() <= to && months.length < 240) {
        months.push(monthKey(cursor.getTime()));
        cursor.setMonth(cursor.getMonth() + 1);
    }

    return months;
}

/** The name of the archive file of a month, inside the file storage of the adapter */
export function archiveFileName(month: string): string {
    return `journal/${month}.jsonl`;
}

/**
 * One cycle per line, so a month can be appended to without reading it as one JSON.
 *
 * @param cycles the cycles to write
 */
export function toJsonLines(cycles: AlarmCycle[]): string {
    return cycles.map(cycle => JSON.stringify(cycle)).join('\n');
}

/**
 * Read what `toJsonLines` wrote.
 *
 * A line that cannot be read is skipped and does not take the whole month with it - an archive is
 * worth more with a hole in it than not at all.
 *
 * @param text the content of an archive file
 */
export function parseJsonLines(text: string): AlarmCycle[] {
    const cycles: AlarmCycle[] = [];

    for (const line of (text || '').split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) {
            continue;
        }
        try {
            const parsed: unknown = JSON.parse(trimmed);
            if (parsed && typeof parsed === 'object') {
                cycles.push(parsed as AlarmCycle);
            }
        } catch {
            // one broken line is not a broken month
        }
    }

    return cycles;
}

/**
 * Put cycles together without keeping any of them twice.
 *
 * The journal in the state and the archive overlap: a cycle is written to the archive when it is
 * closed and stays in the ring buffer until it is pushed out.
 *
 * @param lists the lists to merge, oldest first inside every list
 */
export function mergeCycles(...lists: AlarmCycle[][]): AlarmCycle[] {
    const byId = new Map<string, AlarmCycle>();

    for (const list of lists) {
        for (const cycle of list) {
            // the later list wins: it is the newer state of the same cycle
            byId.set(cycle.id, cycle);
        }
    }

    return [...byId.values()].sort((a, b) => a.activatedAt - b.activatedAt);
}

/** The words the CSV header uses, translated by the adapter */
export interface CsvTexts {
    came: string;
    level: string;
    class: string;
    state: string;
    message: string;
    value: string;
    unit: string;
    acknowledged: string;
    user: string;
    gone: string;
    closed: string;
    count: string;
    source: string;
    group: string;
}

/** One field of a CSV line: a semicolon or a quote inside it must not break the file */
function csvField(value: string | number | boolean | null | undefined): string {
    if (value === undefined || value === null) {
        return '';
    }
    const text = value.toString();
    return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A time as the spreadsheets of the world read it */
function csvTime(ts: number | undefined): string {
    return ts ? new Date(ts).toISOString() : '';
}

/**
 * The journal as a table anybody can open.
 *
 * The separator is the semicolon, because that is what a spreadsheet expects wherever the comma is
 * the decimal separator, and the times are ISO strings, which every tool understands.
 *
 * @param cycles the cycles to write, in the order they should appear
 * @param texts the translated words of the header
 */
export function toCsv(cycles: AlarmCycle[], texts: CsvTexts): string {
    const header = [
        texts.came,
        texts.level,
        texts.class,
        texts.state,
        texts.message,
        texts.value,
        texts.unit,
        texts.acknowledged,
        texts.user,
        texts.gone,
        texts.closed,
        texts.count,
        texts.source,
        texts.group,
    ];

    const lines = cycles.map(cycle =>
        [
            csvTime(cycle.activatedAt),
            cycle.level,
            cycle.alarmName || cycle.alarmClass || '',
            cycle.state,
            cycle.text,
            cycle.val,
            cycle.unit || '',
            csvTime(cycle.acknowledgedAt),
            cycle.ackUser || '',
            csvTime(cycle.clearedAt),
            csvTime(cycle.closedAt),
            cycle.count,
            cycle.stateId || '',
            cycle.group || '',
        ]
            .map(csvField)
            .join(';'),
    );

    return [header.map(csvField).join(';'), ...lines].join('\n');
}
