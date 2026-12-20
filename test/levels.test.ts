import assert from 'node:assert/strict';

import {
    buildAlarmClasses,
    buildClassId,
    builtInClasses,
    builtInId,
    DEFAULT_SEVERITY,
    LEVELS,
    resolveAlarmClass,
    SEVERITY_BANDS,
    severityToLevel,
    sortAlarmClasses,
    SUB_LEVELS,
    type AlarmClass,
} from '../src/lib/levels';

import { evaluateStateMessages, raiseMessage } from '../src/lib/messages';

const CLASSES = builtInClasses();

describe('alarm levels', () => {
    describe('the severity scale', () => {
        it('covers 1 to 1000 without a gap and without an overlap', () => {
            const covered: number[] = [];
            for (const level of LEVELS) {
                for (const subLevel of SUB_LEVELS) {
                    const band = SEVERITY_BANDS[level][subLevel];
                    for (let i = band.from; i <= band.to; i++) {
                        covered.push(i);
                    }
                }
            }

            assert.equal(covered.length, 1000, 'every severity belongs to exactly one band');
            assert.equal(new Set(covered).size, 1000);
        });

        it('keeps the alarm line of OPC UA: everything above 400 is an alarm', () => {
            assert.equal(SEVERITY_BANDS.info.high.to, 400);
            assert.equal(SEVERITY_BANDS.warning.low.from, 401);
        });

        it('finds the level and the sub-level of a severity', () => {
            assert.deepEqual(severityToLevel(1000), { level: 'fatal', subLevel: 'high' });
            assert.deepEqual(severityToLevel(700), { level: 'alarm', subLevel: 'normal' });
            assert.deepEqual(severityToLevel(430), { level: 'warning', subLevel: 'low' });
            assert.deepEqual(severityToLevel(70), { level: 'info', subLevel: 'low' });
        });

        it('pulls a severity of a foreign system back into the scale', () => {
            assert.deepEqual(severityToLevel(5000), { level: 'fatal', subLevel: 'high' });
            assert.deepEqual(severityToLevel(0), { level: 'info', subLevel: 'low' });
            assert.deepEqual(severityToLevel(-17), { level: 'info', subLevel: 'low' });
        });

        it('gives every default severity a place in its own band', () => {
            for (const level of LEVELS) {
                for (const subLevel of SUB_LEVELS) {
                    assert.deepEqual(severityToLevel(DEFAULT_SEVERITY[level][subLevel]), { level, subLevel });
                }
            }
        });
    });

    describe('the twelve built-in classes', () => {
        it('exist for every level and sub-level', () => {
            assert.equal(CLASSES.length, 12);
            assert.ok(CLASSES.every(item => item.builtIn));
            assert.ok(resolveAlarmClass(builtInId('alarm', 'high'), CLASSES));
        });

        it('lets fatal and alarm be acknowledged, warning and info not', () => {
            assert.equal(resolveAlarmClass('fatal.normal', CLASSES)?.requiresAck, true);
            assert.equal(resolveAlarmClass('alarm.normal', CLASSES)?.requiresAck, true);
            assert.equal(resolveAlarmClass('warning.normal', CLASSES)?.requiresAck, false);
            assert.equal(resolveAlarmClass('info.normal', CLASSES)?.requiresAck, false);
        });

        it('lets everything stand except info, which is only an entry', () => {
            assert.equal(resolveAlarmClass('warning.low', CLASSES)?.standing, true);
            assert.equal(resolveAlarmClass('info.high', CLASSES)?.standing, false);
        });

        it('knows a built-in class even without the settings, so a message never loses its level', () => {
            assert.equal(resolveAlarmClass('fatal.high', [])?.severity, DEFAULT_SEVERITY.fatal.high);
            assert.equal(resolveAlarmClass('nothing_like_it', []), null);
        });
    });

    describe('the classes of the installation', () => {
        it('takes the colour of a built-in class out of the settings, but not its level', () => {
            const classes = buildAlarmClasses([
                { id: 'alarm.high', level: 'info', subLevel: 'low', severity: 5, color: '#123456' } as AlarmClass,
            ]);
            const cls = resolveAlarmClass('alarm.high', classes);

            assert.equal(cls?.color, '#123456');
            assert.equal(cls?.level, 'alarm', 'a built-in class stays where it is');
            assert.equal(cls?.severity, DEFAULT_SEVERITY.alarm.high, 'a severity outside the band is refused');
        });

        it('adds the classes of the user and sorts everything by severity', () => {
            const classes = buildAlarmClasses([
                {
                    id: 'boiler',
                    name: 'Boiler pressure',
                    level: 'alarm',
                    subLevel: 'high',
                    severity: 800,
                    standing: true,
                    requiresAck: true,
                },
            ]);

            assert.equal(classes.length, 13);
            assert.equal(classes[0].id, 'fatal.high', 'the most severe first');
            assert.equal(resolveAlarmClass('boiler', classes)?.name, 'Boiler pressure');
        });

        it('acknowledges fatal whatever the settings say', () => {
            const classes = buildAlarmClasses([
                {
                    id: 'boiler',
                    name: 'Boiler',
                    level: 'fatal',
                    subLevel: 'low',
                    severity: 820,
                    standing: true,
                    requiresAck: false,
                },
            ]);

            assert.equal(resolveAlarmClass('boiler', classes)?.requiresAck, true);
        });

        it('sorts the built-in class before an own one of the same severity', () => {
            const own: AlarmClass = {
                id: 'own',
                name: 'Own',
                level: 'alarm',
                subLevel: 'normal',
                severity: DEFAULT_SEVERITY.alarm.normal,
                standing: true,
                requiresAck: true,
            };
            const sorted = sortAlarmClasses([own, ...CLASSES]);
            const index = sorted.findIndex(item => item.id === 'own');

            assert.equal(sorted[index - 1].id, 'alarm.normal');
        });

        it('builds an id out of the name and keeps it unique', () => {
            assert.equal(buildClassId('Kesselüberdruck', []), 'kesseluberdruck');
            assert.equal(buildClassId('Boiler pressure', []), 'boiler_pressure');
            assert.equal(buildClassId('Boiler pressure', ['boiler_pressure']), 'boiler_pressure_2');
            assert.equal(buildClassId('...', []), 'class');
        });
    });

    describe('the duty to acknowledge', () => {
        it('cannot be switched off for fatal, whatever the limit says', () => {
            const ladder = {
                name: 'Memory',
                message: {
                    text: '%n: %s',
                    limits: [
                        { alarmClass: 'warning.normal', limit: 150, requiresAck: true },
                        { alarmClass: 'fatal.normal', limit: 200, requiresAck: false },
                    ],
                },
            };

            const warning = evaluateStateMessages('my.0.mem', ladder, 160, { classes: CLASSES });
            assert.equal(warning.raise[0].requiresAck, true, 'a warning may be given the duty');

            const fatal = evaluateStateMessages('my.0.mem', ladder, 250, { classes: CLASSES });
            assert.equal(fatal.raise[0].requiresAck, true, 'fatal keeps it');
        });

        it('is switched off for a class that does not stand', () => {
            const settings = {
                name: 'Door',
                message: { alarmClass: 'info.normal', requiresAck: true, condition: { value: true } },
            };
            const { raise } = evaluateStateMessages('my.0.door', settings, true, { classes: CLASSES });
            const list = raiseMessage([], raise[0], Date.now()).list;

            assert.equal(list[0].requiresAck, false);
        });
    });

    describe('a class that does not stand', () => {
        const settings = {
            name: 'Door',
            message: { alarmClass: 'info.normal', text: '%n opened', condition: { value: true } },
        };

        it('is raised as an entry, not as a message', () => {
            const { raise } = evaluateStateMessages('my.0.door', settings, true, { classes: CLASSES });

            assert.equal(raise.length, 1);
            assert.equal(raise[0].oneShot, true);
            assert.equal(raise[0].text, 'Door opened');
        });

        it('never asks for an acknowledgement, whatever the state says', () => {
            const withAck = {
                ...settings,
                message: { ...settings.message, requiresAck: true },
            };
            const { raise } = evaluateStateMessages('my.0.door', withAck, true, { classes: CLASSES });
            const list = raiseMessage([], raise[0], Date.now()).list;

            assert.equal(list[0].requiresAck, false);
            assert.equal(list[0].oneShot, true);
        });
    });
});
