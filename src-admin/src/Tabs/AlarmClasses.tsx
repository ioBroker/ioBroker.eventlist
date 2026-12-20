import React, { Component, type CSSProperties, type JSX } from 'react';

import {
    Box,
    Button,
    Checkbox,
    Collapse,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    FormControlLabel,
    IconButton,
    List,
    ListItemButton,
    ListItemText,
    Paper,
    Snackbar,
    TextField,
    Typography,
} from '@mui/material';

import {
    Add as AddIcon,
    Delete as DeleteIcon,
    ExpandLess as ExpandLessIcon,
    ExpandMore as ExpandMoreIcon,
    SettingsBackupRestore as ResetIcon,
} from '@mui/icons-material';

import { ColorPicker, I18n, IconPicker, type AdminConnection } from '@iobroker/gui-components';

import { ICON_PICKER_STYLES } from '../Components/iconPickerStyles';
import ClosableInfo from '../Components/ClosableInfo';
import { classColor, levelLabel, subLevelLabel } from '../Components/AlarmClassSelect';
import {
    buildAlarmClasses,
    buildClassId,
    builtInId,
    DEFAULT_SEVERITY,
    LEVEL_COLORS,
    LEVELS,
    SEVERITY_BANDS,
    SUB_LEVELS,
    type AlarmClass,
    type MessageLevel,
    type SubLevel,
} from '../levels';
import type { EventListNative, MessageLimit, StoredStateSettings, StoredStateValueSettings } from '../types';

const styles: Record<string, CSSProperties> = {
    tab: {
        width: '100%',
        minHeight: '100%',
        padding: 8,
    },
    columns: {
        display: 'flex',
        gap: 16,
        flexWrap: 'wrap',
        alignItems: 'flex-start',
    },
    tree: {
        width: 360,
        maxWidth: '100%',
        padding: 8,
    },
    editor: {
        flexGrow: 1,
        minWidth: 320,
        padding: 16,
    },
    levelRow: {
        fontWeight: 'bold',
    },
    subRow: {
        paddingLeft: 32,
    },
    ownRow: {
        paddingLeft: 56,
    },
    severity: {
        opacity: 0.6,
        fontSize: '0.85em',
        marginLeft: 8,
    },
    field: {
        width: 260,
        marginRight: 16,
        marginBottom: 16,
    },
    iconPicker: {
        display: 'inline-block',
        width: 420,
        maxWidth: '100%',
        verticalAlign: 'top',
    },
    hint: {
        opacity: 0.75,
        fontStyle: 'italic',
        marginBottom: 16,
    },
};

/** How the alarm classes work, shown once above the tree */
const CLASS_PRINCIPLE = [
    'The four levels always exist, every one of them with the sub-levels high, normal and low. They are the twelve classes the plant starts with.',
    'A class of your own sits under one of them: it brings its name, its colour and its icon, and it says whether it has to be acknowledged.',
    'The severity is the number of OPC UA, 1 to 1000. It sorts the messages, and its band decides which level a class belongs to. Everything below 401 is not an alarm but an entry in the event list.',
    'A class that does not stand writes only its coming into the event list: nothing to acknowledge, nothing that stays. That is what the info classes do.',
];

/** What the id of a class of the plant may look like: no dot, so it cannot collide with a built-in one */
const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

interface AlarmClassesProps {
    native: EventListNative;
    socket: AdminConnection;
    adapterName: string;
    instance: number;
    onChange: (attr: string, value: AlarmClass[]) => void;
}

interface AlarmClassesState {
    /** Id of the class that is being edited */
    selected: string;
    /** The levels whose sub-levels are shown */
    expanded: MessageLevel[];
    /** The states that use a class, keyed with the id of the class */
    usage: Record<string, string[]>;
    /** The id while it is being typed, so the field can hold something invalid for a moment */
    editedId: string | null;
    /** A rename that is waiting for the confirmation of the user */
    renameTo: string | null;
    /** A delete that is waiting for the confirmation of the user */
    deleteId: string | null;
    toast: string;
}

/**
 * The editor of the alarm classes.
 *
 * The tree on the left is the whole model in one picture: four levels, three sub-levels each, and
 * under them the classes of the plant. What is selected there is edited on the right.
 */
export default class AlarmClasses extends Component<AlarmClassesProps, AlarmClassesState> {
    constructor(props: AlarmClassesProps) {
        super(props);

        this.state = {
            selected: builtInId('fatal', 'high'),
            expanded: [...LEVELS],
            usage: {},
            editedId: null,
            renameTo: null,
            deleteId: null,
            toast: '',
        };
    }

    componentDidMount(): void {
        void this.readUsage();
    }

    /**
     * Which states use which class.
     *
     * The id of a class travels into the settings of every state that raises a message with it, so
     * renaming or deleting one is only safe when it is known who points at it.
     */
    async readUsage(): Promise<void> {
        const namespace = `${this.props.adapterName}.${this.props.instance || 0}`;
        const usage: Record<string, string[]> = {};

        try {
            const objects = (await this.props.socket.getObjectViewCustom('custom', 'state', '', '香')) as unknown as
                Record<string, Record<string, StoredStateSettings | undefined> | null | undefined> | undefined;

            for (const id of Object.keys(objects || {})) {
                const settings = objects?.[id]?.[namespace];
                if (!settings) {
                    continue;
                }
                for (const classId of AlarmClasses.classesOf(settings)) {
                    usage[classId] = usage[classId] || [];
                    if (!usage[classId].includes(id)) {
                        usage[classId].push(id);
                    }
                }
            }
        } catch (e) {
            console.warn(`Cannot read the states with settings: ${e as string}`);
        }

        this.setState({ usage });
    }

    /** Every class id the settings of one state point at */
    static classesOf(settings: StoredStateSettings): string[] {
        const ids: string[] = [];

        if (settings.message?.alarmClass) {
            ids.push(settings.message.alarmClass);
        }
        settings.message?.limits?.forEach((limit: MessageLimit) => limit.alarmClass && ids.push(limit.alarmClass));
        settings.states?.forEach((item: StoredStateValueSettings) => item.alarmClass && ids.push(item.alarmClass));

        return ids;
    }

    /**
     * Give a class a new id and take every state that uses it with you.
     *
     * @param oldId the id as it was
     * @param newId the id the user typed
     */
    async renameClass(oldId: string, newId: string): Promise<void> {
        const namespace = `${this.props.adapterName}.${this.props.instance || 0}`;
        const ids = this.state.usage[oldId] || [];
        let changed = 0;

        for (const id of ids) {
            try {
                const obj = await this.props.socket.getObject(id);
                const settings = obj?.common?.custom?.[namespace] as StoredStateSettings | undefined;
                if (!obj || !settings) {
                    continue;
                }

                if (settings.message?.alarmClass === oldId) {
                    settings.message.alarmClass = newId;
                }
                settings.message?.limits?.forEach((limit: MessageLimit) => {
                    if (limit.alarmClass === oldId) {
                        limit.alarmClass = newId;
                    }
                });
                settings.states?.forEach((item: StoredStateValueSettings) => {
                    if (item.alarmClass === oldId) {
                        item.alarmClass = newId;
                    }
                });

                await this.props.socket.setObject(id, obj);
                changed++;
            } catch (e) {
                console.error(`Cannot rename the class in ${id}: ${e as string}`);
            }
        }

        const stored = this.stored.map(item => (item.id === oldId ? { ...item, id: newId } : item));
        this.props.onChange('alarmClasses', stored);
        this.setState({ selected: newId, editedId: null, renameTo: null, toast: changed ? `${changed}` : '' }, () =>
            this.readUsage(),
        );
    }

    /** The twelve built-in classes with what the settings say about them, and the classes of the user */
    get classes(): AlarmClass[] {
        return buildAlarmClasses(this.props.native.alarmClasses);
    }

    /** What is stored: the overrides of built-in classes and every class the user added */
    get stored(): AlarmClass[] {
        return Array.isArray(this.props.native.alarmClasses) ? this.props.native.alarmClasses : [];
    }

    /**
     * Write one class back into the settings.
     *
     * A built-in class is only stored if something about it differs from the default, so an
     * untouched installation keeps an empty list.
     *
     * @param cls the class as it looks now
     */
    updateClass(cls: AlarmClass): void {
        const stored = this.stored.filter(item => item.id !== cls.id);
        stored.push(cls);
        this.props.onChange('alarmClasses', stored);
    }

    /** Remove a class of the user, or put a built-in class back to its default */
    removeClass(id: string): void {
        if (this.state.usage[id]?.length) {
            // the states that point at it would silently stop raising their message
            this.setState({ deleteId: id });
            return;
        }
        this.reallyRemoveClass(id);
    }

    reallyRemoveClass(id: string): void {
        this.props.onChange(
            'alarmClasses',
            this.stored.filter(item => item.id !== id),
        );
        if (this.state.selected === id) {
            this.setState({ selected: builtInId('fatal', 'high') });
        }
    }

    /** A name that no other class carries yet: `Boiler`, `Boiler 2`, `Boiler 3` */
    freeName(wish: string): string {
        const taken = this.classes.map(item => (item.name || '').toLowerCase());
        if (!taken.includes(wish.toLowerCase())) {
            return wish;
        }

        let index = 2;
        while (taken.includes(`${wish} ${index}`.toLowerCase())) {
            index++;
        }

        return `${wish} ${index}`;
    }

    /** Whether another class already carries this name */
    isNameTaken(name: string, ownId: string): boolean {
        const wanted = name.trim().toLowerCase();
        return this.classes.some(item => item.id !== ownId && (item.name || '').toLowerCase() === wanted);
    }

    /** A new class under this level and sub-level */
    addClass(level: MessageLevel, subLevel: SubLevel): void {
        const taken = this.classes.map(item => item.id);
        const name = this.freeName(I18n.t('New alarm class'));
        const id = buildClassId(name, taken);

        const cls: AlarmClass = {
            id,
            name,
            level,
            subLevel,
            severity: DEFAULT_SEVERITY[level][subLevel],
            standing: level !== 'info',
            requiresAck: level === 'fatal' || level === 'alarm',
        };

        this.props.onChange('alarmClasses', [...this.stored, cls]);
        this.setState({ selected: id });
    }

    /**
     * The icon picker keeps its `onDrop` in a `useCallback` that depends on `onChange`. A new arrow
     * function on every render makes that callback new every render as well, and the dropzone
     * behind it starts to turn in circles. So the handler is bound once.
     *
     * @param icon what the picker gives back
     */
    onIconChange = (icon: string): void => {
        const cls = this.classes.find(item => item.id === this.state.selected);
        if (cls) {
            this.updateClass({ ...cls, icon: icon || undefined });
        }
    };

    onToggle(level: MessageLevel): void {
        const expanded = [...this.state.expanded];
        const index = expanded.indexOf(level);
        if (index === -1) {
            expanded.push(level);
        } else {
            expanded.splice(index, 1);
        }
        this.setState({ expanded });
    }

    renderTree(): JSX.Element {
        const classes = this.classes;

        return (
            <Paper style={styles.tree}>
                <List dense>
                    {LEVELS.map(level => {
                        const open = this.state.expanded.includes(level);

                        return (
                            <React.Fragment key={level}>
                                <ListItemButton onClick={() => this.onToggle(level)}>
                                    <ListItemText
                                        primary={
                                            <span style={{ ...styles.levelRow, color: LEVEL_COLORS[level] }}>
                                                {levelLabel(level).toUpperCase()}
                                            </span>
                                        }
                                        secondary={`${SEVERITY_BANDS[level].low.from} – ${SEVERITY_BANDS[level].high.to}`}
                                    />
                                    {open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                                </ListItemButton>
                                <Collapse in={open}>
                                    {SUB_LEVELS.map(subLevel => {
                                        const id = builtInId(level, subLevel);
                                        const cls = classes.find(item => item.id === id);
                                        const own = classes.filter(
                                            item => !item.builtIn && item.level === level && item.subLevel === subLevel,
                                        );

                                        return (
                                            <React.Fragment key={id}>
                                                <ListItemButton
                                                    style={styles.subRow}
                                                    selected={this.state.selected === id}
                                                    onClick={() => this.setState({ selected: id, editedId: null })}
                                                >
                                                    <ListItemText
                                                        primary={
                                                            <>
                                                                <span
                                                                    style={{
                                                                        color: cls
                                                                            ? classColor(cls)
                                                                            : LEVEL_COLORS[level],
                                                                    }}
                                                                >
                                                                    {cls?.name || subLevelLabel(subLevel)}
                                                                </span>
                                                                <span style={styles.severity}>{cls?.severity}</span>
                                                            </>
                                                        }
                                                    />
                                                    <IconButton
                                                        size="small"
                                                        title={I18n.t('New alarm class')}
                                                        onClick={e => {
                                                            e.stopPropagation();
                                                            this.addClass(level, subLevel);
                                                        }}
                                                    >
                                                        <AddIcon fontSize="small" />
                                                    </IconButton>
                                                </ListItemButton>
                                                {own.map(item => (
                                                    <ListItemButton
                                                        key={item.id}
                                                        style={styles.ownRow}
                                                        selected={this.state.selected === item.id}
                                                        onClick={() =>
                                                            this.setState({ selected: item.id, editedId: null })
                                                        }
                                                    >
                                                        <ListItemText
                                                            primary={
                                                                <>
                                                                    <span style={{ color: classColor(item) }}>
                                                                        {item.name || item.id}
                                                                    </span>
                                                                    <span style={styles.severity}>{item.severity}</span>
                                                                </>
                                                            }
                                                        />
                                                    </ListItemButton>
                                                ))}
                                            </React.Fragment>
                                        );
                                    })}
                                </Collapse>
                            </React.Fragment>
                        );
                    })}
                </List>
            </Paper>
        );
    }

    renderEditor(): JSX.Element {
        const cls = this.classes.find(item => item.id === this.state.selected);
        if (!cls) {
            return <Paper style={styles.editor} />;
        }

        const band = SEVERITY_BANDS[cls.level][cls.subLevel];
        const stored = this.stored.some(item => item.id === cls.id);
        const nameTaken = !!cls.name && this.isNameTaken(cls.name, cls.id);
        const update = (patch: Partial<AlarmClass>): void => this.updateClass({ ...cls, ...patch });

        return (
            <Paper style={styles.editor}>
                <Typography variant="h6">
                    <span style={{ color: classColor(cls) }}>{cls.name || subLevelLabel(cls.subLevel)}</span>
                    <span style={styles.severity}>{`${levelLabel(cls.level)} · ${subLevelLabel(cls.subLevel)}`}</span>
                </Typography>

                <div style={{ marginTop: 16 }}>
                    <TextField
                        variant="standard"
                        style={styles.field}
                        label={I18n.t('Name of the class')}
                        value={cls.name || ''}
                        error={nameTaken}
                        helperText={
                            nameTaken
                                ? I18n.t('Another class already has this name')
                                : cls.builtIn
                                  ? I18n.t('Empty means the name of the level')
                                  : ''
                        }
                        onChange={e => update({ name: e.target.value || undefined })}
                    />
                    <TextField
                        variant="standard"
                        style={styles.field}
                        label={I18n.t('Severity')}
                        type="number"
                        slotProps={{ htmlInput: { min: band.from, max: band.to } }}
                        value={cls.severity}
                        helperText={`${I18n.t('Inside the band')} ${band.from} – ${band.to} · ${I18n.t('the higher, the more critical')}`}
                        onChange={e => {
                            const value = parseInt(e.target.value, 10);
                            if (!isNaN(value) && value >= band.from && value <= band.to) {
                                update({ severity: value });
                            }
                        }}
                    />
                </div>

                <div>
                    <FormControlLabel
                        title={
                            cls.level === 'fatal'
                                ? I18n.t('A message of the level fatal is always acknowledged')
                                : I18n.t('The operator has to acknowledge the message before it leaves the list')
                        }
                        control={
                            <Checkbox
                                disabled={cls.level === 'fatal'}
                                checked={cls.level === 'fatal' ? true : cls.requiresAck}
                                onChange={e => update({ requiresAck: e.target.checked })}
                            />
                        }
                        label={I18n.t('Must be acknowledged')}
                    />
                    <FormControlLabel
                        title={I18n.t(
                            'Without it the message only writes its coming into the event list: it does not stand and cannot be acknowledged',
                        )}
                        control={
                            <Checkbox
                                checked={cls.standing}
                                onChange={e => update({ standing: e.target.checked })}
                            />
                        }
                        label={I18n.t('The message stands')}
                    />
                </div>

                <div style={{ marginTop: 8 }}>
                    <ColorPicker
                        value={cls.color || ''}
                        style={{ width: 260, display: 'inline-block', marginRight: 16 }}
                        label={I18n.t('Color')}
                        onChange={color => update({ color: color || undefined })}
                    />
                    <Box style={styles.iconPicker}>
                        <IconPicker
                            label={I18n.t('Icon')}
                            customStyles={ICON_PICKER_STYLES}
                            value={cls.icon}
                            onChange={this.onIconChange}
                        />
                    </Box>
                </div>

                <div style={{ marginTop: 16 }}>
                    {cls.builtIn ? (
                        <Button
                            variant="outlined"
                            color="grey"
                            disabled={!stored}
                            startIcon={<ResetIcon />}
                            onClick={() => this.removeClass(cls.id)}
                        >
                            {I18n.t('Back to the default')}
                        </Button>
                    ) : (
                        <Button
                            variant="outlined"
                            color="error"
                            startIcon={<DeleteIcon />}
                            onClick={() => this.removeClass(cls.id)}
                        >
                            {I18n.t('Delete the class')}
                        </Button>
                    )}
                    {this.renderId(cls)}
                </div>
            </Paper>
        );
    }

    /**
     * The id of a class.
     *
     * It is what the settings of a state, the stored messages and a script write down, not the name.
     * A built-in class is its level and its sub-level and cannot be renamed; a class of the plant can
     * be, and every state that points at it is taken along.
     *
     * @param cls the class that is being edited
     */
    renderId(cls: AlarmClass): JSX.Element {
        const used = this.state.usage[cls.id] || [];
        const edited = this.state.editedId ?? cls.id;
        const valid = ID_PATTERN.test(edited);
        const free = !this.classes.some(item => item.id !== cls.id && item.id === edited);

        if (cls.builtIn) {
            return (
                <Typography
                    variant="body2"
                    style={{ ...styles.hint, marginTop: 16 }}
                >
                    {`ID: ${cls.id}`}
                    {used.length ? ` · ${I18n.t('Used by %s states').replace('%s', used.length.toString())}` : ''}
                </Typography>
            );
        }

        return (
            <div style={{ marginTop: 16 }}>
                <TextField
                    variant="standard"
                    style={styles.field}
                    label={I18n.t('ID')}
                    value={edited}
                    error={!valid || !free}
                    helperText={
                        !valid
                            ? I18n.t('Only a-z, 0-9, - and _')
                            : !free
                              ? I18n.t('Another class already has this ID')
                              : used.length
                                ? I18n.t('Used by %s states').replace('%s', used.length.toString())
                                : I18n.t('What the states and the scripts write down')
                    }
                    onChange={e => this.setState({ editedId: e.target.value })}
                    onBlur={() => this.commitId(cls.id)}
                    onKeyUp={e => e.key === 'Enter' && this.commitId(cls.id)}
                />
            </div>
        );
    }

    /** Take over the typed id, if it is a possible one and free */
    commitId(oldId: string): void {
        const newId = (this.state.editedId || '').trim();

        if (!newId || newId === oldId) {
            this.setState({ editedId: null });
            return;
        }
        if (!ID_PATTERN.test(newId) || this.classes.some(item => item.id !== oldId && item.id === newId)) {
            // the field stays red and the old id keeps working
            return;
        }

        if (this.state.usage[oldId]?.length) {
            // the states that use it have to be rewritten, and that is nothing to do silently
            this.setState({ renameTo: newId });
            return;
        }

        void this.renameClass(oldId, newId);
    }

    /** The two questions that must not be answered silently, and the answer to a rename */
    renderDialogs(): JSX.Element {
        const renameFrom = this.state.selected;
        const renameCount = (this.state.usage[renameFrom] || []).length;
        const deleteCount = this.state.deleteId ? (this.state.usage[this.state.deleteId] || []).length : 0;

        return (
            <>
                <Dialog
                    open={!!this.state.renameTo}
                    onClose={() => this.setState({ renameTo: null, editedId: null })}
                >
                    <DialogTitle>{I18n.t('Rename the class')}</DialogTitle>
                    <DialogContent>
                        <DialogContentText>
                            {I18n.t(
                                'The ID is written in the settings of %s states. They are changed with it.',
                            ).replace('%s', renameCount.toString())}
                        </DialogContentText>
                    </DialogContent>
                    <DialogActions>
                        <Button
                            color="grey"
                            onClick={() => this.setState({ renameTo: null, editedId: null })}
                        >
                            {I18n.t('ra_Cancel')}
                        </Button>
                        <Button
                            variant="contained"
                            color="primary"
                            onClick={() => void this.renameClass(renameFrom, this.state.renameTo || '')}
                        >
                            {I18n.t('Rename the class')}
                        </Button>
                    </DialogActions>
                </Dialog>

                <Dialog
                    open={!!this.state.deleteId}
                    onClose={() => this.setState({ deleteId: null })}
                >
                    <DialogTitle>{I18n.t('Delete the class')}</DialogTitle>
                    <DialogContent>
                        <DialogContentText>
                            {I18n.t('%s states use this class. They raise no message any more without it.').replace(
                                '%s',
                                deleteCount.toString(),
                            )}
                        </DialogContentText>
                    </DialogContent>
                    <DialogActions>
                        <Button
                            color="grey"
                            onClick={() => this.setState({ deleteId: null })}
                        >
                            {I18n.t('ra_Cancel')}
                        </Button>
                        <Button
                            variant="contained"
                            color="error"
                            onClick={() => {
                                const id = this.state.deleteId || '';
                                this.setState({ deleteId: null }, () => this.reallyRemoveClass(id));
                            }}
                        >
                            {I18n.t('Delete the class')}
                        </Button>
                    </DialogActions>
                </Dialog>

                <Snackbar
                    open={!!this.state.toast}
                    autoHideDuration={4000}
                    message={I18n.t('%s states were changed with it').replace('%s', this.state.toast)}
                    onClose={() => this.setState({ toast: '' })}
                />
            </>
        );
    }

    render(): JSX.Element {
        return (
            <Box style={styles.tab}>
                <ClosableInfo
                    storeId="eventlist.classPrinciple"
                    lines={CLASS_PRINCIPLE}
                />
                <div style={styles.columns}>
                    {this.renderTree()}
                    {this.renderEditor()}
                </div>
                {this.renderDialogs()}
            </Box>
        );
    }
}
