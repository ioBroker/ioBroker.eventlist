/**
 * The alarm levels and the alarm classes that are built on them.
 *
 * The names and the numbers are taken from the systems that have solved this long ago: the severity
 * of OPC UA (part 9, "Alarms & Conditions") runs from 1 to 1000, and the specification says that
 * everything above 400 is an alarm and everything below is only an event. That is exactly the line
 * between a message that stands in the message list and a line in the event list, so the four levels
 * sit in the four bands of that scale, `info` below the alarm line.
 *
 * Every level carries three sub-levels, as PCS 7 divides its message classes into message types. An
 * alarm class is then a named point in that grid: the plant says `Boiler pressure`, the system knows
 * it as `alarm/high`, severity 770, to be acknowledged, red.
 *
 * The four levels always exist and cannot be deleted; the classes above them are the configurable
 * part.
 */

/** Levels, ordered from the most to the least severe */
export const LEVELS = ['fatal', 'alarm', 'warning', 'info'] as const;

export type MessageLevel = (typeof LEVELS)[number];

/** Sub-levels of every level, ordered from the most to the least severe */
export const SUB_LEVELS = ['high', 'normal', 'low'] as const;

export type SubLevel = (typeof SUB_LEVELS)[number];

/** A range of the severity scale, both ends included */
export interface SeverityBand {
    from: number;
    to: number;
}

/**
 * The severity scale of OPC UA, 1 to 1000, divided into the four levels and their sub-levels.
 *
 * The numbers are written out and not calculated, because they are stored: a class keeps its
 * severity, and the same number has to mean the same thing in every installation and every version.
 */
export const SEVERITY_BANDS: Record<MessageLevel, Record<SubLevel, SeverityBand>> = {
    fatal: { low: { from: 801, to: 860 }, normal: { from: 861, to: 930 }, high: { from: 931, to: 1000 } },
    alarm: { low: { from: 601, to: 660 }, normal: { from: 661, to: 730 }, high: { from: 731, to: 800 } },
    warning: { low: { from: 401, to: 460 }, normal: { from: 461, to: 530 }, high: { from: 531, to: 600 } },
    info: { low: { from: 1, to: 130 }, normal: { from: 131, to: 270 }, high: { from: 271, to: 400 } },
};

/** Severity a class gets when it is created, the round number in the middle of its band */
export const DEFAULT_SEVERITY: Record<MessageLevel, Record<SubLevel, number>> = {
    fatal: { low: 830, normal: 900, high: 970 },
    alarm: { low: 630, normal: 700, high: 770 },
    warning: { low: 430, normal: 500, high: 570 },
    info: { low: 70, normal: 200, high: 330 },
};

/** Colour of a level, used when the class brings no colour of its own */
export const LEVEL_COLORS: Record<MessageLevel, string> = {
    fatal: '#B3122B',
    alarm: '#D9601A',
    warning: '#E0A800',
    info: '#4A7FA5',
};

/** Levels whose classes have to be acknowledged unless the class says otherwise */
export const ACK_BY_DEFAULT: Record<MessageLevel, boolean> = {
    fatal: true,
    alarm: true,
    warning: false,
    info: false,
};

/**
 * An alarm class: what the plant calls the alarm, and everything the message engine needs to handle it.
 *
 * The twelve built-in classes are the levels themselves, `fatal/high` down to `info/low`. Everything
 * the user adds sits next to them in the same grid.
 */
export interface AlarmClass {
    /** Stable id. The built-in ones are `<level>.<subLevel>`, the others a slug of their first name. */
    id: string;
    /** Shown in the GUI. Empty for a built-in class, which is named by its level and sub-level. */
    name?: string;
    level: MessageLevel;
    subLevel: SubLevel;
    /** 1 to 1000, inside the band of its level and sub-level */
    severity: number;
    /**
     * The message stands: it comes, stands, goes, and can be acknowledged.
     *
     * A class without it only writes a line into the event list when its condition is met - the
     * `info` classes do that by default, because below the alarm line of OPC UA there is nothing to
     * acknowledge and nothing to watch.
     */
    standing: boolean;
    /** `fatal` is always acknowledged, whatever is stored here */
    requiresAck: boolean;
    color?: string;
    icon?: string;
    /** One of the twelve levels: it cannot be deleted, and its level and sub-level cannot be changed */
    builtIn?: boolean;
}

export function isLevel(value: unknown): value is MessageLevel {
    return typeof value === 'string' && (LEVELS as readonly string[]).includes(value);
}

export function isSubLevel(value: unknown): value is SubLevel {
    return typeof value === 'string' && (SUB_LEVELS as readonly string[]).includes(value);
}

/** Id of the built-in class of a level and its sub-level */
export function builtInId(level: MessageLevel, subLevel: SubLevel): string {
    return `${level}.${subLevel}`;
}

/**
 * The band a severity falls into.
 *
 * Everything outside 1 to 1000 is clamped, so a foreign system that counts differently still lands
 * somewhere sensible instead of nowhere.
 *
 * @param severity severity of the message
 */
export function severityToLevel(severity: number): { level: MessageLevel; subLevel: SubLevel } {
    const value = Math.min(1000, Math.max(1, Math.round(severity)));

    for (const level of LEVELS) {
        for (const subLevel of SUB_LEVELS) {
            const band = SEVERITY_BANDS[level][subLevel];
            if (value >= band.from && value <= band.to) {
                return { level, subLevel };
            }
        }
    }

    return { level: 'info', subLevel: 'low' };
}

/** The twelve classes that always exist */
export function builtInClasses(): AlarmClass[] {
    const classes: AlarmClass[] = [];

    for (const level of LEVELS) {
        for (const subLevel of SUB_LEVELS) {
            classes.push({
                id: builtInId(level, subLevel),
                level,
                subLevel,
                severity: DEFAULT_SEVERITY[level][subLevel],
                standing: level !== 'info',
                requiresAck: ACK_BY_DEFAULT[level],
                builtIn: true,
            });
        }
    }

    return classes;
}

/**
 * Everything a class says has to be consistent, whoever wrote it into the settings.
 *
 * A stored class is user input: it comes from the instance settings and may name a level that no
 * longer exists or a severity outside its band. `fatal` is acknowledged in any case - that is the
 * one rule the user cannot switch off.
 *
 * @param item the stored class
 */
function normalizeClass(item: AlarmClass): AlarmClass {
    const level = isLevel(item.level) ? item.level : 'info';
    const subLevel = isSubLevel(item.subLevel) ? item.subLevel : 'normal';
    const band = SEVERITY_BANDS[level][subLevel];
    const severity =
        typeof item.severity === 'number' && item.severity >= band.from && item.severity <= band.to
            ? Math.round(item.severity)
            : DEFAULT_SEVERITY[level][subLevel];

    return {
        ...item,
        level,
        subLevel,
        severity,
        standing: item.standing ?? level !== 'info',
        requiresAck: level === 'fatal' ? true : !!item.requiresAck,
    };
}

/**
 * The classes of this installation: the twelve built-in ones, with what the settings say about them,
 * and the classes the user has added.
 *
 * The settings may carry an entry for a built-in class as well - the user is allowed to give `alarm
 * high` its own colour or to switch its acknowledgement off - but not to move it to another level.
 *
 * @param configured what the instance settings hold
 */
export function buildAlarmClasses(configured?: AlarmClass[] | null): AlarmClass[] {
    const stored = Array.isArray(configured) ? configured : [];
    const classes = builtInClasses().map(item => {
        const override = stored.find(other => other?.id === item.id);
        if (!override) {
            return item;
        }
        // level and sub-level of a built-in class are its identity, they are not taken from the settings
        return normalizeClass({ ...item, ...override, level: item.level, subLevel: item.subLevel, builtIn: true });
    });

    for (const item of stored) {
        if (!item?.id || classes.find(other => other.id === item.id)) {
            continue;
        }
        classes.push(normalizeClass({ ...item, builtIn: false }));
    }

    return sortAlarmClasses(classes);
}

/** Most severe first. Inside the same severity the built-in class leads, then it is the name. */
export function sortAlarmClasses(classes: AlarmClass[]): AlarmClass[] {
    return [...classes].sort((a, b) => {
        if (a.severity !== b.severity) {
            return b.severity - a.severity;
        }
        if (!!a.builtIn !== !!b.builtIn) {
            return a.builtIn ? -1 : 1;
        }
        return (a.name || a.id).localeCompare(b.name || b.id);
    });
}

/**
 * The class behind an id.
 *
 * A message whose class was deleted must not disappear: it falls back to the built-in class of the
 * level it looks like, so it keeps standing and keeps its severity.
 *
 * @param id id of the class
 * @param classes all classes of this installation
 */
export function resolveAlarmClass(id: string | undefined | null, classes: AlarmClass[]): AlarmClass | null {
    if (!id) {
        return null;
    }
    const found = classes.find(item => item.id === id);
    if (found) {
        return found;
    }

    // the id of a built-in class is its level and sub-level, so it can be rebuilt without the settings
    const [level, subLevel] = id.split('.');
    if (isLevel(level)) {
        const sub = isSubLevel(subLevel) ? subLevel : 'normal';
        return {
            id,
            level,
            subLevel: sub,
            severity: DEFAULT_SEVERITY[level][sub],
            standing: level !== 'info',
            requiresAck: ACK_BY_DEFAULT[level],
            builtIn: true,
        };
    }

    return null;
}

/**
 * A stable id for a new class, built out of its name.
 *
 * The id travels into the settings of every state that uses the class, so it must not change when
 * the class is renamed later - it is only built once, here.
 *
 * @param name the name the user gave it
 * @param taken the ids that are already in use
 */
export function buildClassId(name: string, taken: string[]): string {
    const slug = (name || '')
        .toLowerCase()
        .replace(/[äàâ]/g, 'a')
        .replace(/[öòô]/g, 'o')
        .replace(/[üùû]/g, 'u')
        .replace(/[éèê]/g, 'e')
        .replace(/ß/g, 'ss')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40);

    const base = slug || 'class';
    if (!taken.includes(base) && !base.includes('.')) {
        return base;
    }

    let index = 2;
    while (taken.includes(`${base}_${index}`)) {
        index++;
    }

    return `${base}_${index}`;
}
