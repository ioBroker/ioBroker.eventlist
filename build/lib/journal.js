"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.findOpenCycle = findOpenCycle;
exports.startCycle = startCycle;
exports.applyToJournal = applyToJournal;
exports.limitJournal = limitJournal;
exports.parseJournal = parseJournal;
exports.queryJournal = queryJournal;
exports.monthKey = monthKey;
exports.monthsBetween = monthsBetween;
exports.archiveFileName = archiveFileName;
exports.toJsonLines = toJsonLines;
exports.parseJsonLines = parseJsonLines;
exports.mergeCycles = mergeCycles;
exports.toCsv = toCsv;
const levels_1 = require("./levels");
/** The severity of a message, also for one that only carries its level */
function severityOf(message) {
    return message.severity ?? levels_1.DEFAULT_SEVERITY[message.level].normal;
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
function findOpenCycle(journal, messageId) {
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
function startCycle(message, now) {
    const cycle = {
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
function applyToJournal(journal, transition, message, now, stillPending) {
    const result = [...journal];
    const open = findOpenCycle(result, message.id);
    const index = open ? result.indexOf(open) : -1;
    if (transition === 'came') {
        if (!open) {
            result.push(startCycle(message, now));
            return result;
        }
        // it came again inside the same cycle: the escalation of a ladder, or a contact that toggles
        const cycle = { ...open, count: message.count || open.count + 1 };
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
    const cycle = { ...open };
    if (transition === 'ack') {
        cycle.acknowledgedAt = message.ackTs || now;
        if (message.ackUser) {
            cycle.ackUser = message.ackUser;
        }
        cycle.state = cycle.clearedAt ? 'CLEARED' : 'ACK';
    }
    else if (transition === 'gone') {
        cycle.clearedAt = message.goneTs || now;
        cycle.state = 'CLEARED';
        cycle.val = message.val;
    }
    else if (transition === 'flapping') {
        cycle.flapping = true;
    }
    else if (transition === 'settled') {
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
function limitJournal(journal, max) {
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
function parseJournal(val, onError) {
    if (!val) {
        return [];
    }
    if (Array.isArray(val)) {
        return val;
    }
    if (typeof val === 'string') {
        try {
            const parsed = JSON.parse(val);
            return Array.isArray(parsed) ? parsed : [];
        }
        catch {
            onError?.(`Cannot parse the alarm journal: "${val}"`);
            return [];
        }
    }
    return [];
}
/**
 * The part of the journal somebody asked for, newest first.
 *
 * @param journal the whole journal, oldest first
 * @param filter what is wanted
 */
function queryJournal(journal, filter = {}) {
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
function monthKey(ts) {
    const date = new Date(ts);
    return `${date.getFullYear()}-${(date.getMonth() + 1).toString().padStart(2, '0')}`;
}
/**
 * Every month between two times, oldest first
 *
 * @param from start of the range
 * @param to end of the range
 */
function monthsBetween(from, to) {
    if (to < from) {
        return [];
    }
    const months = [];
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
function archiveFileName(month) {
    return `journal/${month}.jsonl`;
}
/**
 * One cycle per line, so a month can be appended to without reading it as one JSON.
 *
 * @param cycles the cycles to write
 */
function toJsonLines(cycles) {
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
function parseJsonLines(text) {
    const cycles = [];
    for (const line of (text || '').split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) {
            continue;
        }
        try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed === 'object') {
                cycles.push(parsed);
            }
        }
        catch {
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
function mergeCycles(...lists) {
    const byId = new Map();
    for (const list of lists) {
        for (const cycle of list) {
            // the later list wins: it is the newer state of the same cycle
            byId.set(cycle.id, cycle);
        }
    }
    return [...byId.values()].sort((a, b) => a.activatedAt - b.activatedAt);
}
/** One field of a CSV line: a semicolon or a quote inside it must not break the file */
function csvField(value) {
    if (value === undefined || value === null) {
        return '';
    }
    const text = value.toString();
    return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
/** A time as the spreadsheets of the world read it */
function csvTime(ts) {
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
function toCsv(cycles, texts) {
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
    const lines = cycles.map(cycle => [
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
        .join(';'));
    return [header.map(csvField).join(';'), ...lines].join('\n');
}
//# sourceMappingURL=journal.js.map