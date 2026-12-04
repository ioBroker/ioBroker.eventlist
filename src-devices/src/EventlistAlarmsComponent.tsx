// Alarm widget for the ioBroker device manager.
//
// The tile shows the worst standing alarm, the click opens a dialog with the alarms and the events -
// the same view the vis-2 widget offers, and the settings decide which half of it is shown.
//
// Data sources, both written by the eventlist adapter:
//
//     eventlist.<instance>.messages.list     the standing messages, most severe first
//     eventlist.<instance>.eventJSONList     the event list, newest first
//
// Acknowledging writes the id of the message into `eventlist.<instance>.messages.ack`.

import WidgetGeneric, {
    React,
    MuiMaterial,
    getTileStyles,
    isNeumorphicTheme,
    AdapterReact,
    type WidgetGenericProps,
    type WidgetGenericState,
    type CustomWidgetPlugin,
} from '@iobroker/dm-widgets';
import type {
    BoxProps,
    TypographyProps,
    DialogProps,
    DialogTitleProps,
    DialogContentProps,
    DialogActionsProps,
    ButtonProps,
} from '@mui/material';
import type { ConfigItemPanel, ConfigItemTabs } from '@iobroker/dm-utils';
import type { ConfigItemPanel as JsonConfigItemPanel } from '@iobroker/json-config';
import type { I18n as I18nType, Icon as IconType } from '@iobroker/gui-components';

import { parseEventList, type FormattedEvent } from './EventlistLastEventComponent';

const Box: React.ComponentType<BoxProps> = MuiMaterial?.Box;
const Typography: React.ComponentType<TypographyProps> = MuiMaterial?.Typography;
const Dialog: React.ComponentType<DialogProps> = MuiMaterial?.Dialog;
const DialogTitle: React.ComponentType<DialogTitleProps> = MuiMaterial?.DialogTitle;
const DialogContent: React.ComponentType<DialogContentProps> = MuiMaterial?.DialogContent;
const DialogActions: React.ComponentType<DialogActionsProps> = MuiMaterial?.DialogActions;
const Button: React.ComponentType<ButtonProps> = MuiMaterial?.Button;
const I18n = AdapterReact.I18n as typeof I18nType;
const Icon = AdapterReact.Icon as typeof IconType;

type MessageLevel = 'fatal' | 'alarm' | 'warning' | 'info';

/**
 * The exact time behind a relative one like `5 minutes ago`, for the tooltip of a cell
 *
 * @param ts the timestamp of the row in ms
 */
function exactTime(ts: number | undefined): string | undefined {
    return ts ? new Date(ts).toLocaleString() : undefined;
}

/** Colour of a level, the same one the adapter uses */
const LEVEL_COLORS: Record<MessageLevel, string> = {
    fatal: '#B3122B',
    alarm: '#D9601A',
    warning: '#E0A800',
    info: '#4A7FA5',
};

/**
 * An alarm nobody has acknowledged: its chip flashes between filled and framed, as in a control room. The text stays
 * readable in both phases, the colour comes from `--iob-evl-chip`. Who asked the system for less motion gets a white
 * frame inside the chip instead. The same look as `<iob-eventlist-alarms>` and the vis-2 widget.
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

/**
 * What makes the chip of an alarm flash while it waits for its acknowledgement. The chip takes in addition
 * `key={unacknowledged ? 'unack' : 'ack'}`: a new element when it waits again, as only an element that appears is
 * put in step.
 *
 * @param color the colour of the level or of the alarm class
 * @param unacknowledged it waits for its acknowledgement
 */
function unackChip(
    color: string,
    unacknowledged: boolean,
): {
    ref: ((element: HTMLElement | null) => void) | undefined;
    className: string | undefined;
    style: React.CSSProperties;
} {
    return {
        ref: unacknowledged ? inStep : undefined,
        className: unacknowledged ? 'iob-evl-unack' : undefined,
        style: { '--iob-evl-chip': color } as React.CSSProperties,
    };
}

/** One standing message, as the adapter writes it into `messages.list` */
interface FormattedMessage {
    id: string;
    level: MessageLevel;
    /** Name of the alarm class, empty for one of the twelve built-in ones */
    alarmName?: string;
    text: string;
    /** K = came, KQ = came and acknowledged, KG = gone and not acknowledged */
    state: 'K' | 'KQ' | 'KG' | 'KGQ';
    active: boolean;
    acked: boolean;
    requiresAck: boolean;
    ackable: boolean;
    ts: number;
    lastTs: number;
    count: number;
    stateId?: string;
    val?: string | number | boolean | null;
    unit?: string;
    icon?: string;
    color: string;
    group?: string;
}

/** Where one alarm cycle stands */
type CycleState = 'ACTIVE' | 'ACK' | 'CLEARED' | 'CLOSED';

/** One alarm cycle, as the adapter writes it into `messages.journal` */
interface AlarmCycle {
    id: string;
    messageId: string;
    stateId?: string;
    alarmName?: string;
    level: MessageLevel;
    text: string;
    state: CycleState;
    activatedAt: number;
    acknowledgedAt?: number;
    ackUser?: string;
    clearedAt?: number;
    closedAt?: number;
    count: number;
    val?: string | number | boolean | null;
    unit?: string;
}

interface EventlistAlarmsSettings extends CustomWidgetPlugin {
    /** eventlist adapter instance, e.g. "eventlist.0" */
    instance?: string;
    /** What the dialog shows: both lists, only the alarms, only the events, or the journal */
    show?: 'both' | 'messages' | 'events' | 'journal';
    /** Maximum number of rows per list in the dialog */
    maxRows?: number;
    /** Only alarms of this level, empty means all of them */
    filterLevel?: '' | MessageLevel;
    /** Comma separated state IDs for the event list. Empty shows every event. */
    filter?: string;
    showValue?: boolean;
    showDuration?: boolean;
    /** A click on an alarm acknowledges it */
    allowAck?: boolean;
    /** The journal reads the monthly files of the adapter as well */
    journalArchive?: boolean;
}

interface EventlistAlarmsState extends WidgetGenericState {
    /** The standing messages, most severe first. Null until the first sample arrives. */
    messages: FormattedMessage[] | null;
    events: FormattedEvent[] | null;
    /** One entry per alarm cycle, oldest first */
    journal: AlarmCycle[] | null;
    /** What the monthly files brought, null as long as none were read */
    archived: AlarmCycle[] | null;
    dialogOpen: boolean;
}

/** Parses the alarm journal out of the state value */
export function parseJournalList(value: unknown): AlarmCycle[] {
    if (!value) {
        return [];
    }
    if (Array.isArray(value)) {
        return value as AlarmCycle[];
    }
    if (typeof value === 'string') {
        try {
            const parsed: unknown = JSON.parse(value);
            return Array.isArray(parsed) ? (parsed as AlarmCycle[]) : [];
        } catch {
            return [];
        }
    }
    return [];
}

/** Parses the standing messages out of the state value */
export function parseMessageList(value: unknown): FormattedMessage[] {
    if (!value) {
        return [];
    }
    if (Array.isArray(value)) {
        return value as FormattedMessage[];
    }
    if (typeof value === 'string') {
        try {
            const parsed: unknown = JSON.parse(value);
            return Array.isArray(parsed) ? (parsed as FormattedMessage[]) : [];
        } catch {
            return [];
        }
    }
    return [];
}

export class EventlistAlarmsComponent extends WidgetGeneric<EventlistAlarmsState, EventlistAlarmsSettings> {
    private subscribedMessages: string | null = null;
    private subscribedEvents: string | null = null;
    private subscribedJournal: string | null = null;

    private readonly onJournalChanged = (_id: string, state: ioBroker.State | null | undefined): void => {
        this.setState({ journal: parseJournalList(state?.val) });
    };

    private readonly onMessagesChanged = (_id: string, state: ioBroker.State | null | undefined): void => {
        this.setState({ messages: parseMessageList(state?.val) });
    };

    private readonly onEventsChanged = (_id: string, state: ioBroker.State | null | undefined): void => {
        this.setState({ events: parseEventList(state?.val) });
    };

    constructor(props: WidgetGenericProps<EventlistAlarmsSettings>) {
        super(props);
        this.state = {
            ...this.state,
            messages: null,
            events: null,
            journal: null,
            archived: null,
            dialogOpen: false,
        };
    }

    static override getConfigSchema(): { name: string; schema: ConfigItemPanel | ConfigItemTabs } {
        const schema: JsonConfigItemPanel = {
            type: 'panel',
            items: {
                instance: {
                    type: 'instance',
                    adapter: 'eventlist',
                    label: 'evl_instance',
                    default: 'eventlist.0',
                    sm: 12,
                },
                show: {
                    type: 'select',
                    label: 'evl_show',
                    default: 'both',
                    options: [
                        { value: 'both', label: 'evl_show_both' },
                        { value: 'messages', label: 'evl_show_alarms' },
                        { value: 'events', label: 'evl_show_events' },
                        { value: 'journal', label: 'evl_show_journal' },
                    ],
                    sm: 6,
                },
                filterLevel: {
                    type: 'select',
                    label: 'evl_filter_level',
                    default: '',
                    options: [
                        { value: '', label: 'evl_all_levels' },
                        { value: 'fatal', label: 'evl_level_fatal' },
                        { value: 'alarm', label: 'evl_level_alarm' },
                        { value: 'warning', label: 'evl_level_warning' },
                        { value: 'info', label: 'evl_level_info' },
                    ],
                    sm: 6,
                },
                filter: {
                    type: 'text',
                    label: 'evl_filter',
                    tooltip: 'evl_tooltip_filter',
                    sm: 12,
                },
                maxRows: {
                    type: 'number',
                    label: 'evl_max_rows',
                    min: 0,
                    default: 30,
                    sm: 6,
                },
                icon: {
                    type: 'component',
                    subType: 'iconSelect',
                    label: 'evl_icon',
                    sm: 6,
                },
                showValue: {
                    type: 'checkbox',
                    label: 'evl_show_value',
                    default: true,
                    sm: 6,
                },
                showDuration: {
                    type: 'checkbox',
                    label: 'evl_show_duration',
                    default: false,
                    sm: 6,
                },
                allowAck: {
                    type: 'checkbox',
                    label: 'evl_allow_ack',
                    tooltip: 'evl_tooltip_allow_ack',
                    default: true,
                    sm: 6,
                },
                journalArchive: {
                    type: 'checkbox',
                    label: 'evl_journal_archive',
                    tooltip: 'evl_tooltip_journal_archive',
                    default: false,
                    hidden: 'data.show !== "journal"',
                    sm: 6,
                },
                name: {
                    type: 'text',
                    label: 'evl_name',
                    sm: 6,
                },
            },
        };

        return { name: 'EventlistAlarms', schema: schema as unknown as ConfigItemPanel };
    }

    componentDidMount(): void {
        super.componentDidMount?.();
        this.subscribe();
    }

    componentDidUpdate(prevProps: Readonly<WidgetGenericProps<EventlistAlarmsSettings>>): void {
        super.componentDidUpdate?.(prevProps, this.state);
        if (prevProps.settings.instance !== this.props.settings.instance) {
            this.unsubscribe();
            this.setState({ messages: null, events: null, journal: null });
            this.subscribe();
        }
    }

    componentWillUnmount(): void {
        super.componentWillUnmount?.();
        this.unsubscribe();
    }

    private get namespace(): string {
        return this.props.settings.instance || 'eventlist.0';
    }

    private subscribe(): void {
        this.subscribedMessages = `${this.namespace}.messages.list`;
        this.subscribedEvents = `${this.namespace}.eventJSONList`;
        this.subscribedJournal = `${this.namespace}.messages.journal`;
        this.props.stateContext.getState(this.subscribedMessages, this.onMessagesChanged);
        this.props.stateContext.getState(this.subscribedEvents, this.onEventsChanged);
        this.props.stateContext.getState(this.subscribedJournal, this.onJournalChanged);
    }

    private unsubscribe(): void {
        if (this.subscribedMessages) {
            this.props.stateContext.removeState(this.subscribedMessages, this.onMessagesChanged);
            this.subscribedMessages = null;
        }
        if (this.subscribedEvents) {
            this.props.stateContext.removeState(this.subscribedEvents, this.onEventsChanged);
            this.subscribedEvents = null;
        }
        if (this.subscribedJournal) {
            this.props.stateContext.removeState(this.subscribedJournal, this.onJournalChanged);
            this.subscribedJournal = null;
        }
    }

    /** The alarms this widget shows, filtered by the configured level */
    private getMessages(): FormattedMessage[] {
        const messages = this.state.messages || [];
        const level = this.props.settings.filterLevel;

        return level ? messages.filter(item => item.level === level) : messages;
    }

    /** The events this widget shows, filtered by the configured state IDs */
    private getEvents(): FormattedEvent[] {
        const events = this.state.events || [];
        const filter = (this.props.settings.filter || '')
            .split(',')
            .map(id => id.trim())
            .filter(id => id);

        return filter.length ? events.filter(event => filter.includes(event.id || '')) : events;
    }

    /** The adapter sorts by severity, so the worst alarm is the first one */
    private getWorstMessage(): FormattedMessage | null {
        return this.getMessages()[0] || null;
    }

    /** Write the id of the message into `messages.ack` */
    private acknowledge(message: FormattedMessage): void {
        if (!this.props.settings.allowAck || !message.ackable) {
            return;
        }
        void this.props.stateContext.getSocket().setState(`${this.namespace}.messages.ack`, message.id);
    }

    protected hasTileAction(): boolean {
        return true;
    }

    protected onTileClick(): void {
        this.setState({ dialogOpen: true });
        this.readArchive();
    }

    /** Active as long as an alarm stands */
    protected isTileActive(): boolean {
        return !!this.getWorstMessage();
    }

    protected getAccentColor(): string | undefined {
        const message = this.getWorstMessage();
        return message ? message.color || LEVEL_COLORS[message.level] : undefined;
    }

    protected renderTileIcon(): React.JSX.Element | null {
        const message = this.getWorstMessage();
        const src = (message?.icon && !message.icon.endsWith('default') && message.icon) || this.props.settings?.icon;
        if (!src) {
            return null;
        }
        return (
            <Icon
                src={src}
                style={{ width: '30%', height: '30%', color: message ? this.getAccentColor() : undefined }}
            />
        );
    }

    /** Body of the tile: the worst alarm with its level, text and value */
    private renderBody(compact: boolean): React.JSX.Element {
        const message = this.getWorstMessage();
        const name = this.props.settings.name;
        const color = this.getAccentColor();
        const standing = this.getMessages().length;
        const unacknowledged = this.getMessages().filter(item => item.ackable).length;

        return (
            <Box
                sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '100%',
                    gap: compact ? 0.3 : 0.6,
                    overflow: 'hidden',
                    px: 1,
                    py: 1,
                }}
            >
                {this.renderTileIcon()}
                {name ? (
                    <Typography
                        variant={compact ? 'caption' : 'body2'}
                        sx={{
                            fontWeight: 600,
                            opacity: 0.9,
                            maxWidth: '100%',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                        }}
                    >
                        {name}
                    </Typography>
                ) : null}

                {message ? (
                    <>
                        <style>{UNACK_CSS}</style>
                        <Box
                            key={message.ackable ? 'unack' : 'ack'}
                            {...unackChip(color || LEVEL_COLORS[message.level], message.ackable)}
                            sx={{
                                backgroundColor: color,
                                color: '#FFF',
                                borderRadius: 1,
                                px: 0.8,
                                fontWeight: 700,
                                fontSize: compact ? '0.65rem' : '0.75rem',
                                maxWidth: '100%',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                            }}
                        >
                            {(message.alarmName || I18n.t(`evl_level_${message.level}`)).toUpperCase()}
                        </Box>
                        <Typography
                            sx={{
                                fontSize: compact ? '0.85rem' : '1.05rem',
                                fontWeight: 700,
                                color,
                                textAlign: 'center',
                                maxWidth: '100%',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                            }}
                            title={message.text}
                        >
                            {message.text}
                        </Typography>
                        {this.props.settings.showValue !== false &&
                        message.val !== undefined &&
                        message.val !== null ? (
                            <Typography
                                sx={{
                                    fontSize: compact ? '0.95rem' : '1.2rem',
                                    fontWeight: 700,
                                    color,
                                    fontVariantNumeric: 'tabular-nums',
                                }}
                            >
                                {`${message.val.toString()}${message.unit || ''}`}
                            </Typography>
                        ) : null}
                        <Typography
                            variant="caption"
                            sx={{ opacity: 0.75, whiteSpace: 'nowrap', textAlign: 'center' }}
                        >
                            {[
                                unacknowledged
                                    ? I18n.t('evl_unacknowledged_count').replace('%s', unacknowledged.toString())
                                    : '',
                                standing > 1 ? I18n.t('evl_more_alarms').replace('%s', (standing - 1).toString()) : '',
                            ]
                                .filter(text => text)
                                .join(' · ')}
                        </Typography>
                    </>
                ) : (
                    <Typography
                        variant="caption"
                        sx={{ opacity: 0.7, fontStyle: 'italic' }}
                    >
                        {I18n.t('evl_no_alarms')}
                    </Typography>
                )}
            </Box>
        );
    }

    private renderMessagesTable(): React.JSX.Element {
        const maxRows = this.props.settings.maxRows ?? 30;
        const messages = maxRows > 0 ? this.getMessages().slice(0, maxRows) : this.getMessages();
        const showValue = this.props.settings.showValue !== false;
        const allowAck = this.props.settings.allowAck !== false;

        const headerCell = { textAlign: 'left', padding: '4px 8px', fontWeight: 700, opacity: 0.8 } as const;
        const cell = { padding: '4px 8px', verticalAlign: 'top' } as const;

        if (!messages.length) {
            return <Typography sx={{ opacity: 0.7, fontStyle: 'italic' }}>{I18n.t('evl_no_alarms')}</Typography>;
        }

        return (
            <>
                {/* the dialog is a portal of its own: it brings the flashing along */}
                <style>{UNACK_CSS}</style>
                <Box
                    component="table"
                    sx={{ width: '100%', borderCollapse: 'collapse' }}
                >
                    <thead>
                        <tr>
                            <th style={headerCell}>{I18n.t('evl_level')}</th>
                            <th style={{ ...headerCell, whiteSpace: 'nowrap' }}>{I18n.t('evl_state')}</th>
                            <th style={headerCell}>{I18n.t('evl_message')}</th>
                            {showValue ? <th style={headerCell}>{I18n.t('evl_value')}</th> : null}
                        </tr>
                    </thead>
                    <tbody>
                        {messages.map(message => (
                            <tr
                                key={message.id}
                                style={{
                                    opacity: message.active ? 1 : 0.6,
                                    fontWeight: message.ackable ? 700 : undefined,
                                    cursor: allowAck && message.ackable ? 'pointer' : undefined,
                                }}
                                title={allowAck && message.ackable ? I18n.t('evl_tooltip_ack') : undefined}
                                onClick={() => this.acknowledge(message)}
                            >
                                <td style={cell}>
                                    <span
                                        key={message.ackable ? 'unack' : 'ack'}
                                        ref={message.ackable ? inStep : undefined}
                                        className={message.ackable ? 'iob-evl-unack' : undefined}
                                        style={
                                            {
                                                '--iob-evl-chip': message.color || LEVEL_COLORS[message.level],
                                                backgroundColor: message.color || LEVEL_COLORS[message.level],
                                                color: '#FFF',
                                                borderRadius: 4,
                                                padding: '1px 6px',
                                                fontWeight: 700,
                                                fontSize: '0.75em',
                                                whiteSpace: 'nowrap',
                                            } as React.CSSProperties
                                        }
                                    >
                                        {(message.alarmName || I18n.t(`evl_level_${message.level}`)).toUpperCase()}
                                    </span>
                                </td>
                                <td style={{ ...cell, fontFamily: 'monospace', fontWeight: 700 }}>{message.state}</td>
                                <td style={{ ...cell, color: message.color || LEVEL_COLORS[message.level] }}>
                                    {message.text}
                                </td>
                                {showValue ? (
                                    <td style={cell}>
                                        {message.val === undefined || message.val === null
                                            ? ''
                                            : `${message.val.toString()}${message.unit || ''}`}
                                    </td>
                                ) : null}
                            </tr>
                        ))}
                    </tbody>
                </Box>
            </>
        );
    }

    private renderEventsTable(): React.JSX.Element {
        const maxRows = this.props.settings.maxRows ?? 30;
        const events = maxRows > 0 ? this.getEvents().slice(0, maxRows) : this.getEvents();
        const showValue = this.props.settings.showValue !== false;
        const showDuration = this.props.settings.showDuration === true;

        const headerCell = { textAlign: 'left', padding: '4px 8px', fontWeight: 700, opacity: 0.8 } as const;
        const cell = { padding: '4px 8px', verticalAlign: 'top' } as const;

        if (!events.length) {
            return <Typography sx={{ opacity: 0.7, fontStyle: 'italic' }}>{I18n.t('evl_no_events')}</Typography>;
        }

        return (
            <Box
                component="table"
                sx={{ width: '100%', borderCollapse: 'collapse' }}
            >
                <thead>
                    <tr>
                        <th style={{ ...headerCell, whiteSpace: 'nowrap' }}>{I18n.t('evl_time')}</th>
                        <th style={headerCell}>{I18n.t('evl_event')}</th>
                        {showValue ? <th style={headerCell}>{I18n.t('evl_value')}</th> : null}
                        {showDuration ? <th style={headerCell}>{I18n.t('evl_duration')}</th> : null}
                    </tr>
                </thead>
                <tbody>
                    {events.map(event => (
                        <tr
                            key={event._id}
                            style={{ color: event._style?.color }}
                        >
                            <td
                                style={{ ...cell, whiteSpace: 'nowrap' }}
                                title={exactTime(event._id)}
                            >
                                {event.ts}
                            </td>
                            <td style={cell}>{event.event}</td>
                            {showValue ? (
                                <td style={cell}>
                                    {event.val === undefined || event.val === null ? '' : event.val.toString()}
                                </td>
                            ) : null}
                            {showDuration ? <td style={cell}>{event.duration || ''}</td> : null}
                        </tr>
                    ))}
                </tbody>
            </Box>
        );
    }

    /**
     * The months out of the file storage of the adapter.
     *
     * The state holds the last cycles only, everything before them stands in the monthly files.
     * They do not change any more, so they are read once, when the dialog is opened.
     */
    private readArchive(): void {
        if (this.props.settings.show !== 'journal' || !this.props.settings.journalArchive || this.state.archived) {
            return;
        }

        void this.props.stateContext
            .getSocket()
            .sendTo(this.namespace, 'journal', { archive: true })
            .then((result: unknown) => this.setState({ archived: (result as AlarmCycle[]) || [] }))
            .catch((e: unknown) => console.warn(`Cannot read the alarm archive: ${e}`));
    }

    /** Let the browser save what the journal shows */
    private exportCsv(cycles: AlarmCycle[]): void {
        void this.props.stateContext
            .getSocket()
            .sendTo(this.namespace, 'journalCsv', {
                archive: !!this.props.settings.journalArchive,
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
    private getCycles(): AlarmCycle[] {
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

    /** The alarm cycles, newest first */
    private renderJournalTable(): React.JSX.Element {
        const maxRows = this.props.settings.maxRows ?? 30;
        const all = this.getCycles().reverse();
        const cycles = maxRows > 0 ? all.slice(0, maxRows) : all;

        const headerCell = { textAlign: 'left', padding: '4px 8px', fontWeight: 700, opacity: 0.8 } as const;
        const cell = { padding: '4px 8px', verticalAlign: 'top' } as const;

        if (!cycles.length) {
            return <Typography sx={{ opacity: 0.7, fontStyle: 'italic' }}>{I18n.t('evl_no_journal')}</Typography>;
        }

        return (
            <Box
                component="table"
                sx={{ width: '100%', borderCollapse: 'collapse' }}
            >
                <thead>
                    <tr>
                        <th style={{ ...headerCell, whiteSpace: 'nowrap' }}>{I18n.t('evl_came_at')}</th>
                        <th style={headerCell}>{I18n.t('evl_level')}</th>
                        <th style={headerCell}>{I18n.t('evl_state')}</th>
                        <th style={headerCell}>{I18n.t('evl_message')}</th>
                        <th style={{ ...headerCell, whiteSpace: 'nowrap' }}>{I18n.t('evl_gone_at')}</th>
                    </tr>
                </thead>
                <tbody>
                    {cycles.map(cycle => (
                        <tr
                            key={cycle.id}
                            style={{ opacity: cycle.state === 'CLOSED' ? 0.7 : 1 }}
                        >
                            <td style={{ ...cell, whiteSpace: 'nowrap' }}>
                                {new Date(cycle.activatedAt).toLocaleString()}
                            </td>
                            <td style={cell}>
                                <span
                                    style={{
                                        backgroundColor: LEVEL_COLORS[cycle.level],
                                        color: '#FFF',
                                        borderRadius: 4,
                                        padding: '1px 6px',
                                        fontWeight: 700,
                                        fontSize: '0.75em',
                                        whiteSpace: 'nowrap',
                                    }}
                                >
                                    {(cycle.alarmName || I18n.t(`evl_level_${cycle.level}`)).toUpperCase()}
                                </span>
                            </td>
                            <td style={cell}>{I18n.t(`evl_cycle_${cycle.state}`)}</td>
                            <td style={cell}>{cycle.text}</td>
                            <td style={{ ...cell, whiteSpace: 'nowrap' }}>
                                {cycle.clearedAt ? new Date(cycle.clearedAt).toLocaleString() : ''}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </Box>
        );
    }

    /** The big view, opened by the click on the tile */
    private renderDialog(): React.JSX.Element | null {
        if (!this.state.dialogOpen) {
            return null;
        }
        const show = this.props.settings.show || 'both';

        return (
            <Dialog
                open
                onClose={() => this.setState({ dialogOpen: false })}
                maxWidth="md"
                fullWidth
            >
                <DialogTitle>{this.props.settings.name || I18n.t('evl_alarms_title')}</DialogTitle>
                <DialogContent>
                    {show !== 'events' && show !== 'journal' ? (
                        <Box sx={{ display: 'flex', gap: 3, alignItems: 'baseline', mb: 1 }}>
                            {[
                                {
                                    label: I18n.t('evl_unacknowledged'),
                                    value: this.getMessages().filter(item => item.ackable).length,
                                    color: LEVEL_COLORS.fatal,
                                },
                                {
                                    label: I18n.t('evl_active'),
                                    value: this.getMessages().filter(item => item.active).length,
                                    color: LEVEL_COLORS.alarm,
                                },
                                {
                                    // as the tab of the admin counts them: what stands of the level warning
                                    label: I18n.t('evl_warnings'),
                                    value: this.getMessages().filter(item => item.level === 'warning').length,
                                    color: LEVEL_COLORS.warning,
                                },
                                { label: I18n.t('evl_events'), value: this.getEvents().length, color: undefined },
                            ].map(cell => (
                                <Box
                                    key={cell.label}
                                    sx={{ display: 'flex', gap: 0.5, alignItems: 'baseline' }}
                                >
                                    <Typography
                                        sx={{
                                            fontSize: '1.4rem',
                                            fontWeight: 700,
                                            color: cell.value ? cell.color : undefined,
                                        }}
                                    >
                                        {cell.value}
                                    </Typography>
                                    <Typography sx={{ fontSize: '0.75rem', opacity: 0.7, textTransform: 'uppercase' }}>
                                        {cell.label}
                                    </Typography>
                                </Box>
                            ))}
                        </Box>
                    ) : null}
                    {show !== 'events' && show !== 'journal' ? (
                        <>
                            {show === 'both' ? (
                                <Typography sx={{ fontWeight: 700, opacity: 0.8, mb: 0.5 }}>
                                    {I18n.t('evl_standing_alarms')}
                                </Typography>
                            ) : null}
                            {this.renderMessagesTable()}
                        </>
                    ) : null}
                    {show !== 'messages' && show !== 'journal' ? (
                        <>
                            {show === 'both' ? (
                                <Typography sx={{ fontWeight: 700, opacity: 0.8, mt: 2, mb: 0.5 }}>
                                    {I18n.t('evl_events')}
                                </Typography>
                            ) : null}
                            {this.renderEventsTable()}
                        </>
                    ) : null}
                    {show === 'journal' ? this.renderJournalTable() : null}
                </DialogContent>
                <DialogActions>
                    {show === 'journal' ? (
                        <Button
                            variant="outlined"
                            disabled={!this.getCycles().length}
                            onClick={() => this.exportCsv(this.getCycles())}
                        >
                            {I18n.t('evl_export_csv')}
                        </Button>
                    ) : null}
                    <Button
                        variant="contained"
                        onClick={() => this.setState({ dialogOpen: false })}
                    >
                        {I18n.t('ra_Close')}
                    </Button>
                </DialogActions>
            </Dialog>
        );
    }

    renderCompact(): React.JSX.Element {
        const isActive = this.isTileActive();
        const accent = this.getAccentColor();
        const indicators = this.renderIndicators(this.renderSettingsButton());

        return (
            <Box
                id={String(this.props.widget.id)}
                className={this.getWidgetClass()}
                sx={theme => WidgetGeneric.getStyleCompact(theme)}
            >
                <Box
                    title={I18n.t('evl_open_alarms_hint')}
                    sx={theme => ({
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'center',
                        alignItems: 'center',
                        width: '100%',
                        aspectRatio: '1',
                        overflow: 'hidden',
                        cursor: 'pointer',
                        ...(getTileStyles(theme, isActive, accent, true) as any),
                        padding: isNeumorphicTheme(theme) ? '4px' : '6px',
                    })}
                    onClick={() => this.onTileClick()}
                >
                    <div
                        onClick={e => e.stopPropagation()}
                        style={{ display: 'contents' }}
                    >
                        {indicators}
                    </div>
                    {this.renderBody(true)}
                </Box>
                {this.renderDialog()}
            </Box>
        );
    }

    renderWideTall(): React.JSX.Element {
        const isActive = this.isTileActive();
        const accent = this.getAccentColor();
        const indicators = this.renderIndicators(this.renderSettingsButton());

        return (
            <Box
                id={String(this.props.widget.id)}
                className={this.getWidgetClass()}
                sx={theme => WidgetGeneric.getStyleWideTall(theme)}
            >
                <Box
                    title={I18n.t('evl_open_alarms_hint')}
                    sx={theme => ({
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: '100%',
                        aspectRatio: '2',
                        overflow: 'hidden',
                        cursor: 'pointer',
                        ...(getTileStyles(theme, isActive, accent, true) as any),
                        padding: isNeumorphicTheme(theme) ? '8px' : '12px',
                    })}
                    onClick={() => this.onTileClick()}
                >
                    <div
                        onClick={e => e.stopPropagation()}
                        style={{ display: 'contents' }}
                    >
                        {indicators}
                    </div>
                    {this.renderBody(false)}
                </Box>
                {this.renderDialog()}
            </Box>
        );
    }
}

export default EventlistAlarmsComponent;
