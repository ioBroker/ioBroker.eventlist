import React, { Component, type CSSProperties, type JSX } from 'react';

import { FormControl, InputLabel, ListSubheader, MenuItem, Select, type SelectChangeEvent } from '@mui/material';

import { I18n } from '@iobroker/gui-components';

import {
    builtInId,
    LEVEL_COLORS,
    LEVELS,
    resolveAlarmClass,
    SUB_LEVELS,
    type AlarmClass,
    type MessageLevel,
    type SubLevel,
} from '../levels';

const styles: Record<string, CSSProperties> = {
    levelHeader: {
        fontWeight: 'bold',
        lineHeight: '32px',
    },
    subLevel: {
        paddingLeft: 24,
    },
    ownClass: {
        paddingLeft: 48,
    },
    severity: {
        opacity: 0.6,
        marginLeft: 8,
        fontSize: '0.85em',
    },
};

/** The name of a level, as the GUI writes it */
export function levelLabel(level: MessageLevel): string {
    return I18n.t(`level_${level}`);
}

/** The name of a sub-level, as the GUI writes it */
export function subLevelLabel(subLevel: SubLevel): string {
    return I18n.t(`sub_${subLevel}`);
}

/**
 * The name of a class: its own one, or the level and the sub-level of a built-in class.
 *
 * @param cls the alarm class
 */
export function classLabel(cls: AlarmClass): string {
    if (cls.name) {
        return cls.name;
    }
    return `${levelLabel(cls.level)} · ${subLevelLabel(cls.subLevel)}`;
}

/** The colour a class shows: its own one, or the one of its level */
export function classColor(cls: AlarmClass): string {
    return cls.color || LEVEL_COLORS[cls.level];
}

interface AlarmClassSelectProps {
    /** Label above the dropdown */
    label: string;
    /** Id of the selected class */
    value: string | undefined;
    /** All alarm classes of this installation */
    classes: AlarmClass[];
    disabled?: boolean;
    /** Text of the empty entry. Without it the selection cannot be cleared. */
    emptyText?: string;
    style?: CSSProperties;
    onChange: (id: string) => void;
}

/**
 * The alarm classes as a tree: the four levels, their three sub-levels, and the classes of the plant.
 *
 * A level is only a heading - it is the sum of its sub-levels and nothing a message can be - so the
 * selectable entries are the twelve sub-levels and everything the user has added under them.
 */
export default class AlarmClassSelect extends Component<AlarmClassSelectProps> {
    /** The classes the user has added under this level and sub-level */
    ownClasses(level: MessageLevel, subLevel: SubLevel): AlarmClass[] {
        return this.props.classes.filter(item => !item.builtIn && item.level === level && item.subLevel === subLevel);
    }

    renderValue(id: string): JSX.Element | string {
        if (!id) {
            return <em>{this.props.emptyText || ''}</em>;
        }

        const cls = resolveAlarmClass(id, this.props.classes);
        if (!cls) {
            return id;
        }

        return (
            <span style={{ color: classColor(cls), fontWeight: 'bold' }}>
                {cls.name ? `${cls.name} (${levelLabel(cls.level)} · ${subLevelLabel(cls.subLevel)})` : classLabel(cls)}
            </span>
        );
    }

    render(): JSX.Element {
        const items: JSX.Element[] = [];

        if (this.props.emptyText) {
            items.push(
                <MenuItem
                    key="_empty"
                    value=""
                >
                    <em>{this.props.emptyText}</em>
                </MenuItem>,
            );
        }

        for (const level of LEVELS) {
            items.push(
                <ListSubheader
                    key={level}
                    style={{ ...styles.levelHeader, color: LEVEL_COLORS[level] }}
                >
                    {levelLabel(level).toUpperCase()}
                </ListSubheader>,
            );

            for (const subLevel of SUB_LEVELS) {
                const id = builtInId(level, subLevel);
                const cls = resolveAlarmClass(id, this.props.classes);

                items.push(
                    <MenuItem
                        key={id}
                        value={id}
                        style={styles.subLevel}
                    >
                        <span style={{ color: cls ? classColor(cls) : LEVEL_COLORS[level] }}>
                            {subLevelLabel(subLevel)}
                        </span>
                        <span style={styles.severity}>{cls?.severity}</span>
                    </MenuItem>,
                );

                for (const own of this.ownClasses(level, subLevel)) {
                    items.push(
                        <MenuItem
                            key={own.id}
                            value={own.id}
                            style={styles.ownClass}
                        >
                            <span style={{ color: classColor(own) }}>{own.name || own.id}</span>
                            <span style={styles.severity}>{own.severity}</span>
                        </MenuItem>,
                    );
                }
            }
        }

        return (
            <FormControl
                variant="standard"
                style={this.props.style}
                disabled={this.props.disabled}
            >
                <InputLabel shrink>{this.props.label}</InputLabel>
                <Select
                    variant="standard"
                    displayEmpty={!!this.props.emptyText}
                    value={this.props.value || ''}
                    renderValue={(id: string) => this.renderValue(id)}
                    onChange={(e: SelectChangeEvent<string>) => this.props.onChange(e.target.value)}
                >
                    {items}
                </Select>
            </FormControl>
        );
    }
}
