import React, { type CSSProperties } from 'react';

import type { RxRenderWidgetProps, RxWidgetInfo, VisRxWidgetProps, VisRxWidgetState } from '@iobroker/types-vis-2';

import Generic from './Generic';
import {
    ageText,
    exactTime,
    LEVEL_COLORS,
    parseEventList,
    parseJournal,
    parseMessageList,
    type AlarmCycle,
    type FormattedEvent,
    type FormattedMessage,
    type MessageLevel,
} from './types';

/** What the widget shows */
type Shown = 'both' | 'messages' | 'events';

interface AlarmsRxData {
    instance: string;
    show: Shown;
    /** Share of the height the messages get when both lists are shown, in percent */
    messagesRatio: string;
    maxMessages: string;
    maxEvents: string;
    filterLevel: '' | MessageLevel;
    filterById: string;
    allowAck: boolean;
    showTitles: boolean;
    showSummary: boolean;

    showSince: boolean;
    showCount: boolean;
    showGroup: boolean;
    showMessageValue: boolean;

    showTime: boolean;
    showValue: boolean;
    showDuration: boolean;

    showJournal: boolean;
    maxJournal: string;
    journalArchive: boolean;
    allowExport: boolean;

    defaultStyle: boolean;
    oddBackground: string;
    evenBackground: string;
}

interface AlarmsState extends VisRxWidgetState {
    /** Content of `eventlist.<instance>.messages.list`, null while it is being read */
    messages: FormattedMessage[] | null;
    /** Content of `eventlist.<instance>.eventJSONList`, null while it is being read */
    events: FormattedEvent[] | null;
    /** Content of `eventlist.<instance>.messages.journal`, one entry per alarm cycle */
    journal: AlarmCycle[] | null;
    /** What the monthly files brought, null as long as none were read */
    archived: AlarmCycle[] | null;
}

/**
 * An alarm nobody has acknowledged: its chip flashes between filled and framed, as in a control room. The text stays
 * readable in both phases, the colour comes from `--iob-evl-chip`. Who asked the system for less motion gets a white
 * frame inside the chip instead. The same look as `<iob-eventlist-alarms>` and the widget of the device manager.
 */
const UNACK_CSS = `
.iob-evl-unack {
    box-shadow: inset 0 0 0 1.5px var(--iob-evl-chip);
    animation: iob-evl-unack 1s steps(1, end) infinite;
}
@keyframes iob-evl-unack {
    50% {
        background-color: transparent;
        color: var(--iob-evl-chip);
    }
}
@media (prefers-reduced-motion: reduce) {
    .iob-evl-unack {
        animation: none;
        box-shadow: inset 0 0 0 2px var(--iob-evl-chip), inset 0 0 0 3px #fff;
    }
}
`;

/**
 * Puts a flashing chip in step with the others. A CSS animation counts from the moment its element appears, so an
 * alarm that comes later would flash out of phase; started at the origin of the document's timeline, all are in step.
 *
 * @param element the chip, null when React lets it go
 */
function inStep(element: HTMLElement | null): void {
    element?.getAnimations().forEach(animation => {
        animation.startTime = 0;
    });
}

const styles: Record<string, CSSProperties> = {
    root: {
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
    },
    title: {
        fontWeight: 'bold',
        opacity: 0.8,
        padding: '2px 4px',
        flex: 'none',
    },
    section: {
        minHeight: 0,
        overflowX: 'hidden',
        overflowY: 'auto',
    },
    table: {
        width: '100%',
        borderCollapse: 'collapse',
        tableLayout: 'fixed',
    },
    cell: {
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        padding: '1px 4px',
    },
    levelChip: {
        display: 'inline-block',
        padding: '0 6px',
        borderRadius: 4,
        color: '#FFF',
        fontWeight: 'bold',
        fontSize: '0.75em',
        whiteSpace: 'nowrap',
    },
    stateCode: {
        fontFamily: 'monospace',
        fontWeight: 'bold',
    },
    ackable: {
        cursor: 'pointer',
    },
    empty: {
        opacity: 0.6,
        fontStyle: 'italic',
        padding: 4,
    },
    titleRow: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    exportButton: {
        border: 'none',
        borderRadius: 4,
        padding: '2px 8px',
        cursor: 'pointer',
        background: 'rgba(128, 128, 128, 0.2)',
        color: 'inherit',
        font: 'inherit',
        fontSize: '0.8em',
    },
    summary: {
        display: 'flex',
        gap: 16,
        padding: '2px 4px',
        alignItems: 'baseline',
        flex: 'none',
    },
    summaryCell: {
        display: 'flex',
        alignItems: 'baseline',
        gap: 4,
    },
    summaryValue: {
        fontSize: '1.4em',
        fontWeight: 'bold',
        fontVariantNumeric: 'tabular-nums',
    },
    summaryLabel: {
        fontSize: '0.75em',
        opacity: 0.7,
        textTransform: 'uppercase',
    },
};

/** The same look the event widget offers, so both fit on one view */
const DEFAULT_STYLE = {
    header: { backgroundColor: '#000000', color: '#FFFFFF', fontWeight: 'bold' } as CSSProperties,
    odd: '#a9a9a9',
    even: '#d3d3d3',
};

/**
 * The standing messages and the event list in one widget.
 *
 * What is standing right now, and what has happened - a control room wants both on one view, and
 * the attributes decide how much of each is shown.
 */
export default class Alarms extends Generic<AlarmsRxData, AlarmsState> {
    /** The states this widget is subscribed to, so it can unsubscribe from exactly those */
    private subscribedIds: string[] = [];

    constructor(props: VisRxWidgetProps) {
        super(props);
        this.state = { ...this.state, messages: null, events: null, journal: null, archived: null };
    }

    static getWidgetInfo(): RxWidgetInfo {
        return {
            id: 'tplEventlistAlarms',
            visSet: 'eventlist',
            visSetLabel: 'events',
            visName: 'Alarms',
            visWidgetLabel: 'alarms',
            visPrev: 'widgets/eventlist/img/Prev_Eventlist.png',
            visAttrs: [
                {
                    name: 'common',
                    label: 'group_common',
                    fields: [
                        {
                            name: 'instance',
                            type: 'instance',
                            adapter: 'eventlist',
                            isShort: true,
                            default: '0',
                            label: 'instance',
                        },
                        {
                            name: 'show',
                            type: 'select',
                            default: 'both',
                            label: 'show_what',
                            options: [
                                { value: 'both', label: 'show_both' },
                                { value: 'messages', label: 'show_messages' },
                                { value: 'events', label: 'show_events' },
                            ],
                        },
                        {
                            name: 'messagesRatio',
                            type: 'slider',
                            min: 10,
                            max: 90,
                            step: 5,
                            default: 50,
                            label: 'messages_ratio',
                            hidden: 'data.show !== "both"',
                        },
                        { name: 'showTitles', type: 'checkbox', default: true, label: 'show_titles' },
                        {
                            name: 'showSummary',
                            type: 'checkbox',
                            default: true,
                            label: 'show_summary',
                            tooltip: 'tooltip_show_summary',
                        },
                        {
                            name: 'allowAck',
                            type: 'checkbox',
                            default: false,
                            label: 'allow_ack',
                            tooltip: 'tooltip_allow_ack',
                            hidden: 'data.show === "events"',
                        },
                    ],
                },
                {
                    name: 'messages',
                    label: 'group_messages',
                    hidden: 'data.show === "events"',
                    fields: [
                        { name: 'maxMessages', type: 'number', min: 0, default: 0, label: 'max_rows' },
                        {
                            name: 'filterLevel',
                            type: 'select',
                            default: '',
                            label: 'filter_level',
                            options: [
                                { value: '', label: 'all_levels' },
                                { value: 'fatal', label: 'level_fatal' },
                                { value: 'alarm', label: 'level_alarm' },
                                { value: 'warning', label: 'level_warning' },
                                { value: 'info', label: 'level_info' },
                            ],
                        },
                        { name: 'showSince', type: 'checkbox', default: true, label: 'show_since' },
                        { name: 'showMessageValue', type: 'checkbox', default: true, label: 'show_value' },
                        { name: 'showCount', type: 'checkbox', default: false, label: 'show_count' },
                        { name: 'showGroup', type: 'checkbox', default: false, label: 'show_group' },
                    ],
                },
                {
                    name: 'events',
                    label: 'group_events',
                    hidden: 'data.show === "messages"',
                    fields: [
                        { name: 'maxEvents', type: 'number', min: 0, default: 0, label: 'max_rows' },
                        {
                            name: 'filterById',
                            type: 'text',
                            label: 'filter_by_id',
                            tooltip: 'tooltip_filter_by_id',
                        },
                        { name: 'showTime', type: 'checkbox', default: true, label: 'show_time' },
                        { name: 'showValue', type: 'checkbox', default: true, label: 'show_value' },
                        { name: 'showDuration', type: 'checkbox', default: false, label: 'show_duration' },
                    ],
                },
                {
                    name: 'journal',
                    label: 'group_journal',
                    fields: [
                        {
                            name: 'showJournal',
                            type: 'checkbox',
                            default: false,
                            label: 'show_journal',
                            tooltip: 'tooltip_show_journal',
                        },
                        {
                            name: 'maxJournal',
                            type: 'number',
                            min: 0,
                            default: 20,
                            label: 'max_rows',
                            hidden: '!data.showJournal',
                        },
                        {
                            name: 'journalArchive',
                            type: 'checkbox',
                            default: false,
                            label: 'journal_archive',
                            tooltip: 'tooltip_journal_archive',
                            hidden: '!data.showJournal',
                        },
                        {
                            name: 'allowExport',
                            type: 'checkbox',
                            default: false,
                            label: 'allow_export',
                            tooltip: 'tooltip_allow_export',
                            hidden: '!data.showJournal',
                        },
                    ],
                },
                {
                    name: 'style',
                    label: 'group_style',
                    fields: [
                        {
                            name: 'defaultStyle',
                            type: 'checkbox',
                            default: true,
                            label: 'default_style',
                            tooltip: 'tooltip_default_style',
                        },
                        {
                            name: 'oddBackground',
                            type: 'color',
                            label: 'odd_background',
                            hidden: 'data.defaultStyle',
                        },
                        {
                            name: 'evenBackground',
                            type: 'color',
                            label: 'even_background',
                            hidden: 'data.defaultStyle',
                        },
                    ],
                },
            ],
            visDefaultStyle: { width: '100%', height: 320 },
        };
    }

    // eslint-disable-next-line class-methods-use-this
    getWidgetInfo(): RxWidgetInfo {
        return Alarms.getWidgetInfo();
    }

    componentDidMount(): void {
        super.componentDidMount();
        this.subscribe();
        this.readArchive();
    }

    componentWillUnmount(): void {
        this.unsubscribe();
        super.componentWillUnmount();
    }

    onRxDataChanged(): void {
        // the instance can be changed in the editor at any time
        if (this.subscribedIds[0] !== `${this.namespace}.messages.list`) {
            this.unsubscribe();
            this.setState({ messages: null, events: null, journal: null, archived: null });
            this.subscribe();
            this.readArchive();
        } else if (this.state.rxData.journalArchive && !this.state.archived) {
            this.readArchive();
        }
    }

    /**
     * The months out of the file storage of the adapter.
     *
     * The state holds the last cycles only. A panel that wants to look further back reads the
     * monthly files once - they do not change any more, so once is enough.
     */
    readArchive(): void {
        if (!this.state.rxData.showJournal || !this.state.rxData.journalArchive) {
            return;
        }

        void this.props.context.socket
            .sendTo(this.namespace, 'journal', { archive: true })
            .then((result: unknown) => this.setState({ archived: (result as AlarmCycle[]) || [] }))
            .catch((e: unknown) => console.warn(`Cannot read the alarm archive: ${e}`));
    }

    /** Let the browser save what the journal shows */
    exportCsv(cycles: AlarmCycle[]): void {
        void this.props.context.socket
            .sendTo(this.namespace, 'journalCsv', {
                archive: !!this.state.rxData.journalArchive,
                ids: cycles.map(cycle => cycle.id),
            })
            .then((result: unknown) => {
                const answer = result as { csv?: string; fileName?: string };
                if (!answer?.csv) {
                    return;
                }
                // the BOM in front, so a spreadsheet reads the umlauts
                const blob = new Blob([`\uFEFF${answer.csv}`], { type: 'text/csv;charset=utf-8' });
                const url = window.URL.createObjectURL(blob);
                const link = window.document.createElement('a');
                link.href = url;
                link.download = answer.fileName || 'alarm-journal.csv';
                window.document.body.appendChild(link);
                link.click();
                link.remove();
                window.URL.revokeObjectURL(url);
            })
            .catch((e: unknown) => console.warn(`Cannot export the alarm journal: ${e}`));
    }

    /** The cycles the journal shows: the archive in front of what the state holds */
    journalCycles(): AlarmCycle[] {
        const live = this.state.journal || [];
        if (!this.state.archived?.length) {
            return live;
        }

        // the same cycle can stand in both: what the adapter holds is the newer one
        const byId = new Map<string, AlarmCycle>();
        for (const cycle of [...this.state.archived, ...live]) {
            byId.set(cycle.id, cycle);
        }
        return [...byId.values()].sort((a, b) => a.activatedAt - b.activatedAt);
    }

    /** The instance the widget reads from, `eventlist.0` even if only the number is configured */
    get namespace(): string {
        const instance = this.state.rxData.instance || '0';
        return instance.startsWith('eventlist.') ? instance : `eventlist.${instance}`;
    }

    onMessagesChanged = (id: string, state: ioBroker.State | null | undefined): void => {
        if (this.subscribedIds.includes(id)) {
            this.setState({ messages: parseMessageList(state?.val) });
        }
    };

    onEventsChanged = (id: string, state: ioBroker.State | null | undefined): void => {
        if (this.subscribedIds.includes(id)) {
            this.setState({ events: parseEventList(state?.val) });
        }
    };

    onJournalChanged = (id: string, state: ioBroker.State | null | undefined): void => {
        if (this.subscribedIds.includes(id)) {
            this.setState({ journal: parseJournal(state?.val) });
        }
    };

    subscribe(): void {
        const messagesId = `${this.namespace}.messages.list`;
        const eventsId = `${this.namespace}.eventJSONList`;
        const journalId = `${this.namespace}.messages.journal`;
        this.subscribedIds = [messagesId, eventsId, journalId];

        void this.props.context.socket.subscribeState(messagesId, this.onMessagesChanged);
        void this.props.context.socket.subscribeState(eventsId, this.onEventsChanged);
        void this.props.context.socket.subscribeState(journalId, this.onJournalChanged);
    }

    unsubscribe(): void {
        if (this.subscribedIds.length) {
            this.props.context.socket.unsubscribeState(this.subscribedIds[0], this.onMessagesChanged);
            this.props.context.socket.unsubscribeState(this.subscribedIds[1], this.onEventsChanged);
            this.props.context.socket.unsubscribeState(this.subscribedIds[2], this.onJournalChanged);
            this.subscribedIds = [];
        }
    }

    /** One line for the editor, so the widget does not look broken while nothing stands */
    static getSampleMessages(): FormattedMessage[] {
        return [
            {
                id: 'sample',
                level: 'alarm',
                text: Generic.t('sample_message'),
                state: 'K',
                active: true,
                acked: false,
                requiresAck: true,
                ackable: true,
                ts: Date.now() - 300000,
                lastTs: Date.now() - 300000,
                count: 1,
                priority: 50,
                val: 92,
                unit: '%',
                color: LEVEL_COLORS.alarm,
            },
        ];
    }

    getVisibleMessages(): FormattedMessage[] {
        let messages = this.state.messages || [];

        if (!messages.length && this.props.editMode) {
            messages = Alarms.getSampleMessages();
        }
        if (this.state.rxData.filterLevel) {
            messages = messages.filter(item => item.level === this.state.rxData.filterLevel);
        }

        const max = parseInt(this.state.rxData.maxMessages, 10) || 0;
        return max > 0 ? messages.slice(0, max) : messages;
    }

    getVisibleEvents(): FormattedEvent[] {
        let events = this.state.events || [];

        const filter = (this.state.rxData.filterById || '')
            .split(',')
            .map(id => id.trim())
            .filter(id => id);
        if (filter.length) {
            events = events.filter(event => filter.includes(event.id || ''));
        }

        const max = parseInt(this.state.rxData.maxEvents, 10) || 0;
        return max > 0 ? events.slice(0, max) : events;
    }

    getRowStyle(index: number): CSSProperties {
        const { defaultStyle, oddBackground, evenBackground } = this.state.rxData;
        const odd = !!(index % 2);

        if (defaultStyle) {
            return { backgroundColor: odd ? DEFAULT_STYLE.odd : DEFAULT_STYLE.even };
        }
        const background = odd ? oddBackground : evenBackground;
        return background ? { backgroundColor: background } : {};
    }

    /** Acknowledge one message, if the widget is allowed to */
    acknowledge(message: FormattedMessage): void {
        if (!this.state.rxData.allowAck || !message.ackable || this.props.editMode) {
            return;
        }
        void this.props.context.socket.setState(`${this.namespace}.messages.ack`, message.id);
    }

    /**
     * The numbers an operator looks at first: what nobody has seen, what is active, and how much
     * noise is in the event list.
     */
    renderSummary(): React.JSX.Element {
        const messages = this.state.messages || [];
        const cells = [
            {
                label: Generic.t('unacknowledged'),
                value: messages.filter(item => item.ackable).length,
                color: LEVEL_COLORS.fatal,
            },
            {
                label: Generic.t('active'),
                value: messages.filter(item => item.active).length,
                color: LEVEL_COLORS.alarm,
            },
            {
                // as the tab of the admin counts them: what stands of the level warning
                label: Generic.t('warnings'),
                value: messages.filter(item => item.level === 'warning').length,
                color: LEVEL_COLORS.warning,
            },
            {
                label: Generic.t('events'),
                value: (this.state.events || []).length,
                color: undefined,
            },
        ];

        return (
            <div style={styles.summary}>
                {cells.map(cell => (
                    <div
                        key={cell.label}
                        style={styles.summaryCell}
                    >
                        <span style={{ ...styles.summaryValue, color: cell.value ? cell.color : undefined }}>
                            {cell.value}
                        </span>
                        <span style={styles.summaryLabel}>{cell.label}</span>
                    </div>
                ))}
            </div>
        );
    }

    renderMessages(): React.JSX.Element {
        const messages = this.getVisibleMessages();
        const { showSince, showCount, showGroup, showMessageValue, defaultStyle } = this.state.rxData;

        if (!messages.length) {
            return <div style={styles.empty}>{Generic.t('no_messages')}</div>;
        }

        return (
            <>
                <style>{UNACK_CSS}</style>
                <table style={styles.table}>
                    <thead>
                        <tr style={defaultStyle ? DEFAULT_STYLE.header : undefined}>
                            <th style={{ ...styles.cell, width: 110, textAlign: 'left' }}>
                                {Generic.t('header_level')}
                            </th>
                            <th style={{ ...styles.cell, width: 40 }}>{Generic.t('header_state')}</th>
                            {showSince ? (
                                <th style={{ ...styles.cell, width: 90, textAlign: 'right' }}>
                                    {Generic.t('header_since')}
                                </th>
                            ) : null}
                            <th style={{ ...styles.cell, textAlign: 'left' }}>{Generic.t('header_message')}</th>
                            {showMessageValue ? (
                                <th style={{ ...styles.cell, width: 90, textAlign: 'right' }}>
                                    {Generic.t('header_value')}
                                </th>
                            ) : null}
                            {showCount ? (
                                <th style={{ ...styles.cell, width: 50, textAlign: 'right' }}>
                                    {Generic.t('header_count')}
                                </th>
                            ) : null}
                            {showGroup ? (
                                <th style={{ ...styles.cell, width: 90, textAlign: 'left' }}>
                                    {Generic.t('header_group')}
                                </th>
                            ) : null}
                        </tr>
                    </thead>
                    <tbody>
                        {messages.map((message, index) => (
                            <tr
                                key={message.id}
                                style={{
                                    ...this.getRowStyle(index),
                                    ...(message.ackable && this.state.rxData.allowAck ? styles.ackable : undefined),
                                    // what nobody has seen yet catches the eye, what has gone may fade
                                    fontWeight: message.ackable ? 'bold' : undefined,
                                    opacity: message.active ? 1 : 0.6,
                                }}
                                title={
                                    message.ackable && this.state.rxData.allowAck ? Generic.t('tooltip_ack') : undefined
                                }
                                onClick={() => this.acknowledge(message)}
                            >
                                <td style={styles.cell}>
                                    <span
                                        // a new element when it waits again: only an element that appears is put in step
                                        key={message.ackable ? 'unack' : 'ack'}
                                        ref={message.ackable ? inStep : undefined}
                                        className={message.ackable ? 'iob-evl-unack' : undefined}
                                        style={
                                            {
                                                ...styles.levelChip,
                                                backgroundColor: message.color || LEVEL_COLORS[message.level],
                                                '--iob-evl-chip': message.color || LEVEL_COLORS[message.level],
                                            } as CSSProperties
                                        }
                                    >
                                        {(message.alarmName || Generic.t(`level_${message.level}`)).toUpperCase()}
                                    </span>
                                </td>
                                <td style={{ ...styles.cell, ...styles.stateCode, textAlign: 'center' }}>
                                    {message.state}
                                </td>
                                {showSince ? (
                                    <td
                                        style={{ ...styles.cell, textAlign: 'right' }}
                                        title={exactTime(message.ts)}
                                    >
                                        {ageText(Date.now() - message.ts, word => Generic.t(word))}
                                    </td>
                                ) : null}
                                <td
                                    style={{ ...styles.cell, color: message.color || LEVEL_COLORS[message.level] }}
                                    title={message.text}
                                >
                                    {message.text}
                                </td>
                                {showMessageValue ? (
                                    <td style={{ ...styles.cell, textAlign: 'right' }}>
                                        {message.val === undefined || message.val === null
                                            ? ''
                                            : `${message.val.toString()}${message.unit || ''}`}
                                    </td>
                                ) : null}
                                {showCount ? (
                                    <td style={{ ...styles.cell, textAlign: 'right' }}>
                                        {message.count > 1 ? message.count : ''}
                                    </td>
                                ) : null}
                                {showGroup ? <td style={styles.cell}>{message.group || ''}</td> : null}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </>
        );
    }

    renderEvents(): React.JSX.Element {
        const events = this.getVisibleEvents();
        const { showTime, showValue, showDuration, defaultStyle } = this.state.rxData;

        if (!events.length) {
            return <div style={styles.empty}>{Generic.t('no_events')}</div>;
        }

        return (
            <table style={styles.table}>
                <thead>
                    <tr style={defaultStyle ? DEFAULT_STYLE.header : undefined}>
                        {showTime ? (
                            <th style={{ ...styles.cell, width: 110, textAlign: 'right' }}>
                                {Generic.t('header_time')}
                            </th>
                        ) : null}
                        <th style={{ ...styles.cell, textAlign: 'left' }}>{Generic.t('header_event')}</th>
                        {showValue ? (
                            <th style={{ ...styles.cell, width: 90, textAlign: 'right' }}>
                                {Generic.t('header_value')}
                            </th>
                        ) : null}
                        {showDuration ? (
                            <th style={{ ...styles.cell, width: 90, textAlign: 'right' }}>
                                {Generic.t('header_duration')}
                            </th>
                        ) : null}
                    </tr>
                </thead>
                <tbody>
                    {events.map((event, index) => (
                        <tr
                            key={event._id ?? index}
                            style={{ ...this.getRowStyle(index), ...event._style }}
                        >
                            {showTime ? (
                                <td
                                    style={{ ...styles.cell, textAlign: 'right' }}
                                    title={exactTime(event._id)}
                                >
                                    {event.ts}
                                </td>
                            ) : null}
                            <td
                                style={styles.cell}
                                title={event.event}
                            >
                                {event.event}
                            </td>
                            {showValue ? (
                                <td style={{ ...styles.cell, textAlign: 'right' }}>
                                    {event.val === undefined || event.val === null ? '' : event.val.toString()}
                                </td>
                            ) : null}
                            {showDuration ? (
                                <td style={{ ...styles.cell, textAlign: 'right' }}>{event.duration || ''}</td>
                            ) : null}
                        </tr>
                    ))}
                </tbody>
            </table>
        );
    }

    /** The alarm cycles, newest first: what happened and how it ended */
    renderJournal(): React.JSX.Element {
        const max = parseInt(this.state.rxData.maxJournal, 10) || 0;
        const all = this.journalCycles().reverse();
        const cycles = max > 0 ? all.slice(0, max) : all;
        const { defaultStyle } = this.state.rxData;

        if (!cycles.length) {
            return <div style={styles.empty}>{Generic.t('no_journal')}</div>;
        }

        return (
            <table style={styles.table}>
                <thead>
                    <tr style={defaultStyle ? DEFAULT_STYLE.header : undefined}>
                        <th style={{ ...styles.cell, width: 110, textAlign: 'left' }}>{Generic.t('header_came')}</th>
                        <th style={{ ...styles.cell, width: 110, textAlign: 'left' }}>{Generic.t('header_level')}</th>
                        <th style={{ ...styles.cell, width: 90 }}>{Generic.t('header_state')}</th>
                        <th style={{ ...styles.cell, textAlign: 'left' }}>{Generic.t('header_message')}</th>
                        <th style={{ ...styles.cell, width: 110, textAlign: 'right' }}>{Generic.t('header_gone')}</th>
                    </tr>
                </thead>
                <tbody>
                    {cycles.map((cycle, index) => (
                        <tr
                            key={cycle.id}
                            style={{ ...this.getRowStyle(index), opacity: cycle.state === 'CLOSED' ? 0.7 : 1 }}
                        >
                            <td style={styles.cell}>{new Date(cycle.activatedAt).toLocaleString()}</td>
                            <td style={styles.cell}>
                                <span style={{ ...styles.levelChip, backgroundColor: LEVEL_COLORS[cycle.level] }}>
                                    {(cycle.alarmName || Generic.t(`level_${cycle.level}`)).toUpperCase()}
                                </span>
                            </td>
                            <td style={{ ...styles.cell, textAlign: 'center' }}>{Generic.t(`cycle_${cycle.state}`)}</td>
                            <td
                                style={styles.cell}
                                title={cycle.text}
                            >
                                {cycle.text}
                            </td>
                            <td style={{ ...styles.cell, textAlign: 'right' }}>
                                {cycle.clearedAt ? new Date(cycle.clearedAt).toLocaleString() : ''}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        );
    }

    renderWidgetBody(props: RxRenderWidgetProps): React.JSX.Element {
        super.renderWidgetBody(props);

        const show = this.state.rxData.show || 'both';
        const both = show === 'both';
        const ratio = parseInt(this.state.rxData.messagesRatio, 10) || 50;
        const titles = this.state.rxData.showTitles !== false;

        return (
            <div style={styles.root}>
                {this.state.rxData.showSummary !== false && show !== 'events' ? this.renderSummary() : null}
                {show !== 'events' ? (
                    <>
                        {titles ? <div style={styles.title}>{Generic.t('standing_messages')}</div> : null}
                        <div style={{ ...styles.section, flex: both ? ratio : 1 }}>{this.renderMessages()}</div>
                    </>
                ) : null}
                {show !== 'messages' ? (
                    <>
                        {titles ? <div style={styles.title}>{Generic.t('events')}</div> : null}
                        <div style={{ ...styles.section, flex: both ? 100 - ratio : 1 }}>{this.renderEvents()}</div>
                    </>
                ) : null}
                {this.state.rxData.showJournal ? (
                    <>
                        {titles || this.state.rxData.allowExport ? (
                            <div style={styles.titleRow}>
                                <div style={styles.title}>{titles ? Generic.t('alarm_journal') : ''}</div>
                                {this.state.rxData.allowExport ? (
                                    <button
                                        type="button"
                                        style={styles.exportButton}
                                        title={Generic.t('export_csv')}
                                        onClick={() => this.exportCsv(this.journalCycles())}
                                    >
                                        {Generic.t('export_csv')}
                                    </button>
                                ) : null}
                            </div>
                        ) : null}
                        <div style={{ ...styles.section, flex: 1 }}>{this.renderJournal()}</div>
                    </>
                ) : null}
            </div>
        );
    }
}
