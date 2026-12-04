import assert from 'node:assert/strict';

import {
    applyToJournal,
    archiveFileName,
    findOpenCycle,
    limitJournal,
    mergeCycles,
    monthKey,
    monthsBetween,
    parseJournal,
    parseJsonLines,
    queryJournal,
    startCycle,
    toCsv,
    toJsonLines,
    type AlarmCycle,
} from '../src/lib/journal';
import { acknowledgeMessages, clearMessage, raiseMessage, type PendingMessage } from '../src/lib/messages';

const NOW = new Date(2026, 0, 15, 10, 0, 0).getTime();
const LATER = NOW + 60000;

/** Let a message come and write the cycle it starts */
function came(journal: AlarmCycle[], list: PendingMessage[], id: string, level: 'fatal' | 'alarm', ts: number) {
    const change = raiseMessage(list, { id, level, text: `${id} is high`, stateId: `my.0.${id}` }, ts);
    let result = journal;
    for (const { transition, message } of change.transitions) {
        result = applyToJournal(result, transition, message, ts, true);
    }
    return { journal: result, list: change.list };
}

describe('alarm journal', () => {
    describe('one cycle', () => {
        it('starts when the alarm comes', () => {
            const { journal } = came([], [], 'boiler', 'fatal', NOW);

            assert.equal(journal.length, 1);
            assert.equal(journal[0].id, `boiler#${NOW}`);
            assert.equal(journal[0].state, 'ACTIVE');
            assert.equal(journal[0].activatedAt, NOW);
            assert.equal(journal[0].stateId, 'my.0.boiler');
            assert.equal(journal[0].acknowledgedAt, undefined);
        });

        it('writes the acknowledgement without ending the cycle', () => {
            const first = came([], [], 'boiler', 'fatal', NOW);
            const acked = acknowledgeMessages(first.list, 'boiler', LATER, 'ben');

            let journal = first.journal;
            for (const { transition, message } of acked.transitions) {
                journal = applyToJournal(journal, transition, message, LATER, true);
            }

            assert.equal(journal.length, 1, 'still one cycle');
            assert.equal(journal[0].state, 'ACK', 'the condition is still true');
            assert.equal(journal[0].acknowledgedAt, LATER);
            assert.equal(journal[0].ackUser, 'ben');
            assert.equal(journal[0].closedAt, undefined);
        });

        it('closes only when the alarm has gone and was acknowledged', () => {
            const first = came([], [], 'boiler', 'fatal', NOW);
            const acked = acknowledgeMessages(first.list, 'boiler', LATER, 'ben');
            let journal = first.journal;
            for (const { transition, message } of acked.transitions) {
                journal = applyToJournal(journal, transition, message, LATER, true);
            }

            const gone = clearMessage(acked.list, 'boiler', LATER + 1000, undefined);
            for (const { transition, message } of gone.transitions) {
                journal = applyToJournal(
                    journal,
                    transition,
                    message,
                    LATER + 1000,
                    gone.list.some(item => item.id === message.id),
                );
            }

            assert.equal(journal[0].state, 'CLOSED');
            assert.equal(journal[0].clearedAt, LATER + 1000);
            assert.equal(journal[0].closedAt, LATER + 1000);
        });

        it('keeps a gone alarm open until somebody acknowledges it', () => {
            const first = came([], [], 'boiler', 'fatal', NOW);
            const gone = clearMessage(first.list, 'boiler', LATER, undefined);

            let journal = first.journal;
            for (const { transition, message } of gone.transitions) {
                journal = applyToJournal(journal, transition, message, LATER, true);
            }

            assert.equal(journal[0].state, 'CLEARED', 'it is not closed, nobody has seen it');
            assert.equal(journal[0].clearedAt, LATER);
            assert.equal(journal[0].closedAt, undefined);
        });
    });

    describe('several cycles', () => {
        it('counts a repetition inside the cycle instead of starting a new one', () => {
            const first = came([], [], 'boiler', 'fatal', NOW);
            const gone = clearMessage(first.list, 'boiler', NOW + 1000, undefined);
            const again = came(first.journal, gone.list, 'boiler', 'fatal', NOW + 2000);

            assert.equal(again.journal.length, 1, 'nobody acknowledged it, so it is the same cycle');
            assert.equal(again.journal[0].count, 2);
            assert.equal(again.journal[0].state, 'ACTIVE');
            assert.equal(again.journal[0].clearedAt, undefined, 'it is back');
        });

        it('starts a new cycle when a closed alarm comes back', () => {
            const first = came([], [], 'boiler', 'fatal', NOW);
            const acked = acknowledgeMessages(first.list, 'boiler', NOW + 500, 'ben');
            let journal = first.journal;
            for (const { transition, message } of acked.transitions) {
                journal = applyToJournal(journal, transition, message, NOW + 500, true);
            }
            const gone = clearMessage(acked.list, 'boiler', NOW + 1000, undefined);
            for (const { transition, message } of gone.transitions) {
                journal = applyToJournal(journal, transition, message, NOW + 1000, false);
            }

            const again = came(journal, gone.list, 'boiler', 'fatal', NOW + 5000);

            assert.equal(again.journal.length, 2, 'a new occurrence is a new cycle');
            assert.equal(again.journal[0].state, 'CLOSED');
            assert.equal(again.journal[1].state, 'ACTIVE');
            assert.equal(again.journal[1].activatedAt, NOW + 5000);
            assert.notEqual(again.journal[0].id, again.journal[1].id);
        });

        it('keeps the most severe level a cycle reached', () => {
            let list = raiseMessage([], { id: 'p', level: 'warning', text: 'W', severity: 500 }, NOW).list;
            let journal = applyToJournal([], 'came', list[0], NOW, true);

            const escalated = raiseMessage(list, { id: 'p', level: 'fatal', text: 'F', severity: 900 }, LATER);
            list = escalated.list;
            for (const { transition, message } of escalated.transitions) {
                journal = applyToJournal(journal, transition, message, LATER, true);
            }

            assert.equal(journal.length, 1);
            assert.equal(journal[0].level, 'fatal');
            assert.equal(journal[0].severity, 900);
        });
    });

    describe('the open cycle', () => {
        it('is the newest one that is not closed', () => {
            const closed: AlarmCycle = {
                id: 'a#1',
                messageId: 'a',
                level: 'fatal',
                severity: 900,
                text: 'A',
                state: 'CLOSED',
                activatedAt: 1,
                count: 1,
            };
            const open: AlarmCycle = { ...closed, id: 'a#2', state: 'ACTIVE', activatedAt: 2 };

            assert.equal(findOpenCycle([closed], 'a'), undefined);
            assert.equal(findOpenCycle([closed, open], 'a')?.id, 'a#2');
            assert.equal(findOpenCycle([closed, open], 'b'), undefined);
        });
    });

    describe('the length of the journal', () => {
        const cycles = (count: number, state: AlarmCycle['state'] = 'CLOSED'): AlarmCycle[] =>
            Array.from({ length: count }, (_, i) => ({
                id: `c${i}`,
                messageId: `c${i}`,
                level: 'alarm' as const,
                severity: 700,
                text: `C${i}`,
                state,
                activatedAt: NOW + i,
                count: 1,
            }));

        it('throws the oldest closed cycles out', () => {
            const limited = limitJournal(cycles(10), 4);

            assert.equal(limited.length, 4);
            assert.deepEqual(
                limited.map(item => item.id),
                ['c6', 'c7', 'c8', 'c9'],
            );
        });

        it('never throws an open cycle away', () => {
            const journal = [...cycles(5), ...cycles(3, 'ACTIVE').map(item => ({ ...item, id: `${item.id}_open` }))];
            const limited = limitJournal(journal, 3);

            assert.equal(limited.filter(item => item.state === 'ACTIVE').length, 3);
            assert.equal(limited.filter(item => item.state === 'CLOSED').length, 0);
        });

        it('switches the journal off with zero', () => {
            assert.deepEqual(limitJournal(cycles(5), 0), []);
        });
    });

    describe('reading and asking', () => {
        const journal: AlarmCycle[] = [
            {
                id: 'a#1',
                messageId: 'a',
                stateId: 'my.0.boiler',
                level: 'fatal',
                severity: 900,
                text: 'Boiler',
                state: 'CLOSED',
                activatedAt: NOW,
                clearedAt: NOW + 1000,
                closedAt: NOW + 1000,
                count: 1,
            },
            {
                id: 'b#1',
                messageId: 'b',
                stateId: 'my.0.tank',
                level: 'warning',
                severity: 500,
                text: 'Tank',
                state: 'ACTIVE',
                activatedAt: NOW + 5000,
                count: 1,
            },
        ];

        it('answers newest first', () => {
            assert.deepEqual(
                queryJournal(journal).map(item => item.id),
                ['b#1', 'a#1'],
            );
        });

        it('filters by level, source and what is still open', () => {
            assert.deepEqual(
                queryJournal(journal, { level: 'fatal' }).map(item => item.id),
                ['a#1'],
            );
            assert.deepEqual(
                queryJournal(journal, { stateId: 'tank' }).map(item => item.id),
                ['b#1'],
            );
            assert.deepEqual(
                queryJournal(journal, { openOnly: true }).map(item => item.id),
                ['b#1'],
            );
            assert.deepEqual(
                queryJournal(journal, { to: NOW + 1 }).map(item => item.id),
                ['a#1'],
            );
            assert.equal(queryJournal(journal, { limit: 1 }).length, 1);
        });

        it('reads what the state holds and survives rubbish', () => {
            assert.equal(parseJournal(JSON.stringify(journal)).length, 2);
            assert.deepEqual(parseJournal(''), []);
            assert.deepEqual(parseJournal('{not json'), []);
            assert.equal(parseJournal(journal).length, 2);
        });
    });

    describe('the cycle of a message', () => {
        it('takes over what the message brings', () => {
            const list = raiseMessage(
                [],
                {
                    id: 'my.0.temp',
                    stateId: 'my.0.temp',
                    alarmClass: 'boiler',
                    alarmName: 'Boiler pressure',
                    level: 'alarm',
                    severity: 770,
                    text: 'too hot',
                    val: 92,
                    unit: '°C',
                    group: 'boiler',
                },
                NOW,
            ).list;

            const cycle = startCycle(list[0], NOW);

            assert.equal(cycle.alarmClass, 'boiler');
            assert.equal(cycle.alarmName, 'Boiler pressure');
            assert.equal(cycle.severity, 770);
            assert.equal(cycle.val, 92);
            assert.equal(cycle.unit, '°C');
            assert.equal(cycle.group, 'boiler');
        });
    });
});

describe('the archive of the journal', () => {
    const cycle = (id: string, activatedAt: number): AlarmCycle => ({
        id,
        messageId: id,
        level: 'alarm',
        severity: 700,
        text: `Alarm ${id}`,
        state: 'CLOSED',
        activatedAt,
        count: 1,
    });

    it('names a month and a file the way it will be found again', () => {
        assert.equal(monthKey(new Date(2026, 8, 6, 12).getTime()), '2026-09');
        assert.equal(archiveFileName('2026-09'), 'journal/2026-09.jsonl');
    });

    it('lists every month a range touches', () => {
        const from = new Date(2025, 10, 20).getTime();
        const to = new Date(2026, 1, 3).getTime();

        assert.deepEqual(monthsBetween(from, to), ['2025-11', '2025-12', '2026-01', '2026-02']);
        assert.deepEqual(monthsBetween(to, from), [], 'a range that runs backwards has no month');
    });

    it('writes one cycle per line and reads it back', () => {
        const cycles = [cycle('a', NOW), cycle('b', NOW + 1000)];
        const text = toJsonLines(cycles);

        assert.equal(text.split('\n').length, 2);
        assert.deepEqual(parseJsonLines(text), cycles);
    });

    it('does not let one broken line take the whole month with it', () => {
        const text = `${JSON.stringify(cycle('a', NOW))}\n{ this is not json\n${JSON.stringify(cycle('b', NOW + 1))}`;
        const read = parseJsonLines(text);

        assert.equal(read.length, 2);
        assert.deepEqual(
            read.map(item => item.id),
            ['a', 'b'],
        );
    });

    it('merges the archive with the journal without keeping anything twice', () => {
        const archived = [cycle('a', NOW), cycle('b', NOW + 1000)];
        const open: AlarmCycle = { ...cycle('b', NOW + 1000), state: 'ACTIVE' };
        const merged = mergeCycles(archived, [open, cycle('c', NOW + 2000)]);

        assert.deepEqual(
            merged.map(item => item.id),
            ['a', 'b', 'c'],
        );
        assert.equal(merged[1].state, 'ACTIVE', 'the newer state of the same cycle wins');
    });

    describe('the CSV', () => {
        const texts = {
            came: 'Came at',
            level: 'Level',
            class: 'Class',
            state: 'State',
            message: 'Message',
            value: 'Value',
            unit: 'Unit',
            acknowledged: 'Acknowledged at',
            user: 'User',
            gone: 'Gone at',
            closed: 'Closed at',
            count: 'Count',
            source: 'Source',
            group: 'Group',
        };

        it('writes a header and one line per cycle', () => {
            const csv = toCsv([cycle('a', NOW)], texts);
            const lines = csv.split('\n');

            assert.equal(lines.length, 2);
            assert.ok(lines[0].startsWith('Came at;Level;Class;State;Message'));
            assert.ok(lines[1].includes('alarm;;CLOSED;Alarm a'));
        });

        it('does not let a semicolon in the text break the table', () => {
            const tricky: AlarmCycle = { ...cycle('a', NOW), text: 'Pressure; too "high"' };
            const line = toCsv([tricky], texts).split('\n')[1];

            assert.ok(line.includes('"Pressure; too ""high"""'), line);
            assert.equal(line.split(';').length, 15, 'the quoted text keeps its own field');
        });
    });
});
