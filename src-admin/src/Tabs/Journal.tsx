import React, { Component, type ComponentType, type CSSProperties, type JSX } from 'react';

import {
    Box,
    Checkbox,
    CircularProgress,
    FormControlLabel,
    IconButton,
    LinearProgress,
    Snackbar,
    MenuItem,
    Paper,
    Select,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    TextField,
    Toolbar,
    Tooltip,
    Typography,
    type SelectChangeEvent,
} from '@mui/material';

import { Download as IconDownload } from '@mui/icons-material';

import { I18n, Utils, withWidth, type AdminConnection, type Width } from '@iobroker/gui-components';

import { formatValue } from '../formatValue';
import { levelLabel } from '../Components/AlarmClassSelect';
import { LEVEL_COLORS, MESSAGE_LEVELS, type EventListNative, type MessageLevel } from '../types';
import moment, { setMomentLocale } from '../momentLocale';

/** Where one alarm cycle stands */
type CycleState = 'ACTIVE' | 'ACK' | 'CLEARED' | 'CLOSED';

/** One alarm cycle, as the adapter writes it into `messages.journal` */
type AlarmCycle = {
    id: string;
    messageId: string;
    stateId?: string;
    alarmClass?: string;
    alarmName?: string;
    level: MessageLevel;
    severity: number;
    text: string;
    val?: string | number | boolean | null;
    unit?: string;
    group?: string;
    state: CycleState;
    activatedAt: number;
    acknowledgedAt?: number;
    ackUser?: string;
    clearedAt?: number;
    closedAt?: number;
    count: number;
    flapping?: boolean;
};

/** Colour of the state of a cycle: what is over is quiet, what is open is not */
const STATE_COLORS: Record<CycleState, string | undefined> = {
    ACTIVE: LEVEL_COLORS.fatal,
    ACK: LEVEL_COLORS.alarm,
    CLEARED: LEVEL_COLORS.warning,
    CLOSED: undefined,
};

const styles: Record<string, CSSProperties> = {
    tab: {
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
    },
    toolbarRoot: {
        paddingLeft: 16,
        paddingRight: 8,
        gap: 8,
    },
    toolbarTitle: {
        flex: '1 1 100%',
    },
    filter: {
        minWidth: 140,
    },
    search: {
        minWidth: 180,
    },
    tableContainer: {
        flex: 1,
        minHeight: 0,
        overflow: 'auto',
    },
    stateChip: {
        display: 'inline-block',
        padding: '1px 6px',
        borderRadius: 4,
        fontWeight: 'bold',
        fontSize: 11,
        border: '1px solid',
        whiteSpace: 'nowrap',
    },
    levelChip: {
        display: 'inline-block',
        padding: '2px 8px',
        borderRadius: 4,
        color: '#FFF',
        fontWeight: 'bold',
        fontSize: 12,
        whiteSpace: 'nowrap',
    },
    tdNarrow: {
        whiteSpace: 'nowrap',
    },
    archive: {
        whiteSpace: 'nowrap',
    },
    stateName: {
        lineHeight: '16px',
    },
    stateIdSmall: {
        fontSize: 10,
        lineHeight: '12px',
        opacity: 0.7,
    },
    closed: {
        opacity: 0.7,
    },
    empty: {
        padding: 32,
        textAlign: 'center',
        opacity: 0.7,
    },
};

interface JournalProps {
    socket: AdminConnection;
    native: EventListNative;
    instance: number;
    adapterName: string;
    /** Provided by withWidth */
    width?: Width;
}

interface JournalState {
    journal: AlarmCycle[] | null;
    /** Whether the comma is the decimal separator of this installation */
    isFloatComma: boolean;
    filterLevel: MessageLevel | '';
    /** Only the cycles that are not closed yet */
    openOnly: boolean;
    /** Substring of the source or of the text */
    search: string;
    /** Whether the monthly files are read as well */
    archive: boolean;
    /** What the monthly files brought, null while nothing was read */
    archived: AlarmCycle[] | null;
    /** Whether the archive or the export is being fetched at the moment */
    working: boolean;
    /** What went wrong the last time, shown in a toast */
    error: string;
    /** The name of every state a cycle points at, keyed by its ID */
    stateNames: Record<string, string>;
}

/**
 * The alarm journal: what happened, cycle by cycle.
 *
 * The message table says what stands right now, the event list says what happened at a moment. This
 * is the third view a control room needs: one line per alarm cycle, with the four times of its life
 * - came, acknowledged, gone, closed - so that a night shift can be read the next morning.
 */
class Journal extends Component<JournalProps, JournalState> {
    private readonly journalId: string;
    /** The times are shown relative, so they have to be refreshed even without a change */
    private timeInterval: ReturnType<typeof setInterval> | null = null;

    constructor(props: JournalProps) {
        super(props);

        setMomentLocale(this.props.native.language);

        this.state = {
            journal: null,
            isFloatComma: false,
            filterLevel: '',
            openOnly: false,
            search: '',
            archive: false,
            archived: null,
            working: false,
            error: '',
            stateNames: {},
        };

        this.journalId = `${this.props.adapterName}.${this.props.instance}.messages.journal`;
    }

    componentDidMount(): void {
        void this.props.socket
            .getSystemConfig()
            .then(systemConfig => this.setState({ isFloatComma: !!systemConfig?.common?.isFloatComma }));

        void this.props.socket.getState(this.journalId).then(state => {
            const journal = Journal.parse(state);
            this.setState({ journal }, () => void this.readNames(journal.map(cycle => cycle.stateId)));
            void this.props.socket.subscribeState(this.journalId, this.onStateChanged);
        });

        this.timeInterval = setInterval(() => this.forceUpdate(), 30000);
    }

    componentWillUnmount(): void {
        this.props.socket.unsubscribeState(this.journalId, this.onStateChanged);
        if (this.timeInterval) {
            clearInterval(this.timeInterval);
            this.timeInterval = null;
        }
    }

    onStateChanged = (_id: string, state: ioBroker.State | null | undefined): void => {
        const journal = Journal.parse(state);
        this.setState({ journal }, () => void this.readNames(journal.map(cycle => cycle.stateId)));
    };

    get instanceId(): string {
        return `${this.props.adapterName}.${this.props.instance}`;
    }

    /**
     * Read the monthly files, or forget them again
     *
     * The state holds only the last cycles, everything before them stands in the files of the
     * adapter. They are read once and put in front of the journal.
     *
     * @param archive whether the archive is wanted
     */
    readArchive(archive: boolean): void {
        if (!archive) {
            this.setState({ archive: false, archived: null });
            return;
        }

        this.setState({ archive: true, working: true }, () => {
            this.props.socket
                .sendTo(this.instanceId, 'journal', { archive: true })
                .then(result => {
                    const archived = (result as AlarmCycle[]) || [];
                    this.setState(
                        { archived, working: false },
                        () => void this.readNames(archived.map(cycle => cycle.stateId)),
                    );
                })
                .catch((e: unknown) =>
                    this.setState({
                        archive: false,
                        archived: null,
                        working: false,
                        error: `${I18n.t('Cannot read the archive')}: ${e as string}`,
                    }),
                );
        });
    }

    /** Let the browser save what the table shows */
    exportCsv(cycles: AlarmCycle[]): void {
        this.setState({ working: true }, () => {
            this.props.socket
                .sendTo(this.instanceId, 'journalCsv', {
                    archive: this.state.archive,
                    ids: cycles.map(cycle => cycle.id),
                })
                .then(result => {
                    const answer = result as unknown as { csv?: string; fileName?: string };
                    this.setState({ working: false });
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
                .catch((e: unknown) =>
                    this.setState({
                        working: false,
                        error: `${I18n.t('Cannot export the journal')}: ${e as string}`,
                    }),
                );
        });
    }

    /**
     * Read the names of the states the rows point at, the way the event list shows them.
     *
     * An ID says where an alarm comes from, a name says what it is. Both belong there, so the name
     * stands above and the ID under it.
     *
     * @param ids the state IDs of the rows
     */
    async readNames(ids: (string | undefined)[]): Promise<void> {
        const names = { ...this.state.stateNames };
        let found = false;

        for (const id of new Set(ids.filter((id): id is string => !!id))) {
            if (names[id] !== undefined) {
                continue;
            }
            try {
                const obj = await this.props.socket.getObject(id);
                names[id] = obj ? Utils.getObjectNameFromObj(obj, I18n.getLanguage()) : id;
            } catch {
                names[id] = id;
            }
            found = true;
        }

        if (found) {
            this.setState({ stateNames: names });
        }
    }

    /**
     * The cell of a state: its name, and the ID under it
     *
     * @param stateId the ID of the state, if the row has one
     */
    renderStateId(stateId?: string): React.JSX.Element {
        const name = stateId ? this.state.stateNames[stateId] : '';

        return (
            <>
                <div style={styles.stateName}>{name || stateId || ''}</div>
                {name && stateId && name !== stateId ? <div style={styles.stateIdSmall}>{stateId}</div> : null}
            </>
        );
    }

    static parse(state: ioBroker.State | null | undefined): AlarmCycle[] {
        try {
            return state?.val ? (JSON.parse(state.val as string) as AlarmCycle[]) : [];
        } catch {
            return [];
        }
    }

    /** How long the alarm condition was true, or how long it has been true already */
    static durationText(cycle: AlarmCycle): string {
        const end = cycle.clearedAt || Date.now();
        const ms = Math.max(0, end - cycle.activatedAt);

        const minutes = Math.floor(ms / 60000);
        if (minutes < 1) {
            return `${Math.round(ms / 1000)} ${I18n.t('seconds')}`;
        }
        if (minutes < 60) {
            return `${minutes} ${I18n.t('minutes')}`;
        }
        const hours = Math.floor(minutes / 60);
        if (hours < 24) {
            const rest = minutes % 60;
            return `${hours} ${I18n.t('hours')}${rest ? ` ${rest} ${I18n.t('minutes')}` : ''}`;
        }
        const days = Math.floor(hours / 24);
        return `${days} ${I18n.t('days')}${hours % 24 ? ` ${hours % 24} ${I18n.t('hours')}` : ''}`;
    }

    /** The cycles the filters let through, newest first */
    getCycles(): AlarmCycle[] {
        const search = this.state.search.trim().toLowerCase();
        const live = this.state.journal || [];

        // the same cycle can stand in both: what the adapter holds is the newer one
        let all = live;
        if (this.state.archived?.length) {
            const byId = new Map<string, AlarmCycle>();
            for (const cycle of [...this.state.archived, ...live]) {
                byId.set(cycle.id, cycle);
            }
            all = [...byId.values()].sort((a, b) => a.activatedAt - b.activatedAt);
        }

        return all
            .filter(item => {
                if (this.state.filterLevel && item.level !== this.state.filterLevel) {
                    return false;
                }
                if (this.state.openOnly && item.state === 'CLOSED') {
                    return false;
                }
                if (
                    search &&
                    !(item.stateId || '').toLowerCase().includes(search) &&
                    !item.text.toLowerCase().includes(search) &&
                    !(item.alarmName || '').toLowerCase().includes(search)
                ) {
                    return false;
                }
                return true;
            })
            .slice()
            .reverse();
    }

    renderToolbar(cycles: AlarmCycle[]): JSX.Element {
        return (
            <Toolbar
                variant="dense"
                style={styles.toolbarRoot}
            >
                <Typography
                    style={styles.toolbarTitle}
                    variant="h6"
                    component="div"
                >
                    {`${I18n.t('Alarm journal')} (${cycles.length})`}
                </Typography>

                <TextField
                    variant="standard"
                    style={styles.search}
                    label={I18n.t('Search')}
                    value={this.state.search}
                    onChange={e => this.setState({ search: e.target.value })}
                />

                <Select
                    variant="standard"
                    style={styles.filter}
                    displayEmpty
                    value={this.state.filterLevel}
                    onChange={(e: SelectChangeEvent<string>) =>
                        this.setState({ filterLevel: e.target.value as MessageLevel | '' })
                    }
                >
                    <MenuItem value="">
                        <em>{I18n.t('All levels')}</em>
                    </MenuItem>
                    {MESSAGE_LEVELS.map(level => (
                        <MenuItem
                            key={level}
                            value={level}
                        >
                            <span style={{ color: LEVEL_COLORS[level], fontWeight: 'bold' }}>
                                {levelLabel(level).toUpperCase()}
                            </span>
                        </MenuItem>
                    ))}
                </Select>

                <FormControlLabel
                    control={
                        <Checkbox
                            checked={this.state.openOnly}
                            onChange={e => this.setState({ openOnly: e.target.checked })}
                        />
                    }
                    label={I18n.t('Only what is not closed')}
                />

                {this.props.native.journalArchive ? (
                    <Tooltip title={I18n.t('Reads the monthly files of the adapter as well')}>
                        <FormControlLabel
                            style={styles.archive}
                            control={
                                <Checkbox
                                    checked={this.state.archive}
                                    onChange={e => this.readArchive(e.target.checked)}
                                />
                            }
                            label={I18n.t('With the archive')}
                        />
                    </Tooltip>
                ) : null}

                {this.state.working ? (
                    <CircularProgress size={24} />
                ) : (
                    <Tooltip title={I18n.t('Export what is shown as CSV')}>
                        <span>
                            <IconButton
                                size="small"
                                disabled={!cycles.length}
                                onClick={() => this.exportCsv(cycles)}
                            >
                                <IconDownload />
                            </IconButton>
                        </span>
                    </Tooltip>
                )}
            </Toolbar>
        );
    }

    renderRow(cycle: AlarmCycle): JSX.Element {
        const narrowWidth = this.props.width === 'xs' || this.props.width === 'sm';
        const dateFormat = this.props.native.dateFormat || 'MMM Do, HH:mm:ss';
        const color = STATE_COLORS[cycle.state];

        return (
            <TableRow
                key={cycle.id}
                hover
                style={cycle.state === 'CLOSED' ? styles.closed : undefined}
            >
                <TableCell style={styles.tdNarrow}>{moment(cycle.activatedAt).format(dateFormat)}</TableCell>
                <TableCell style={styles.tdNarrow}>
                    <span style={{ ...styles.levelChip, backgroundColor: LEVEL_COLORS[cycle.level] }}>
                        {(cycle.alarmName || levelLabel(cycle.level)).toUpperCase()}
                    </span>
                </TableCell>
                <TableCell align="center">
                    <span style={{ ...styles.stateChip, color, borderColor: color || 'currentColor' }}>
                        {I18n.t(`cycle_${cycle.state}`)}
                    </span>
                </TableCell>
                <TableCell>{cycle.text}</TableCell>
                {!narrowWidth ? (
                    <TableCell align="right">{formatValue(cycle.val, this.state.isFloatComma, cycle.unit)}</TableCell>
                ) : null}
                {!narrowWidth ? (
                    <TableCell
                        style={styles.tdNarrow}
                        title={cycle.ackUser ? `${I18n.t('Acknowledged')}: ${cycle.ackUser}` : undefined}
                    >
                        {cycle.acknowledgedAt ? moment(cycle.acknowledgedAt).format(dateFormat) : ''}
                    </TableCell>
                ) : null}
                {!narrowWidth ? (
                    <TableCell style={styles.tdNarrow}>
                        {cycle.clearedAt ? moment(cycle.clearedAt).format(dateFormat) : ''}
                    </TableCell>
                ) : null}
                {!narrowWidth ? <TableCell style={styles.tdNarrow}>{Journal.durationText(cycle)}</TableCell> : null}
                {!narrowWidth ? <TableCell align="right">{cycle.count > 1 ? cycle.count : ''}</TableCell> : null}
                {!narrowWidth && this.props.native.stateId ? (
                    <TableCell>{this.renderStateId(cycle.stateId)}</TableCell>
                ) : null}
            </TableRow>
        );
    }

    renderTable(cycles: AlarmCycle[]): JSX.Element {
        const narrowWidth = this.props.width === 'xs' || this.props.width === 'sm';

        if (!cycles.length) {
            return (
                <Box style={styles.empty}>
                    <Typography>{I18n.t('The journal is empty')}</Typography>
                </Box>
            );
        }

        return (
            <TableContainer style={styles.tableContainer}>
                <Table
                    stickyHeader
                    size="small"
                >
                    <TableHead>
                        <TableRow>
                            <TableCell>{I18n.t('Came at')}</TableCell>
                            <TableCell>{I18n.t('Level')}</TableCell>
                            <TableCell align="center">{I18n.t('State')}</TableCell>
                            <TableCell>{I18n.t('Message')}</TableCell>
                            {!narrowWidth ? <TableCell align="right">{I18n.t('Value')}</TableCell> : null}
                            {!narrowWidth ? <TableCell>{I18n.t('Acknowledged at')}</TableCell> : null}
                            {!narrowWidth ? <TableCell>{I18n.t('Gone at')}</TableCell> : null}
                            {!narrowWidth ? <TableCell>{I18n.t('Duration')}</TableCell> : null}
                            {!narrowWidth ? <TableCell align="right">{I18n.t('Count')}</TableCell> : null}
                            {!narrowWidth && this.props.native.stateId ? (
                                <TableCell>{I18n.t('State ID')}</TableCell>
                            ) : null}
                        </TableRow>
                    </TableHead>
                    <TableBody>{cycles.map(cycle => this.renderRow(cycle))}</TableBody>
                </Table>
            </TableContainer>
        );
    }

    render(): JSX.Element {
        if (!this.state.journal) {
            return (
                <Paper style={styles.tab}>
                    <LinearProgress />
                </Paper>
            );
        }

        const cycles = this.getCycles();

        return (
            <Paper style={styles.tab}>
                {this.renderToolbar(cycles)}
                {this.renderTable(cycles)}
                <Snackbar
                    open={!!this.state.error}
                    autoHideDuration={6000}
                    message={this.state.error}
                    onClose={() => this.setState({ error: '' })}
                />
            </Paper>
        );
    }
}

export default withWidth()(Journal) as unknown as ComponentType<Omit<JournalProps, 'width'>>;
