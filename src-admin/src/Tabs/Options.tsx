import React, { Component, type ComponentType, type CSSProperties, type JSX } from 'react';

import {
    TextField,
    Button,
    Select,
    InputLabel,
    MenuItem,
    FormControl,
    FormHelperText,
    Snackbar,
    IconButton,
    FormControlLabel,
    Checkbox,
    Accordion,
    AccordionSummary,
    AccordionDetails,
    Typography,
    Fab,
    type SelectChangeEvent,
} from '@mui/material';

import {
    ExpandMore as ExpandMoreIcon,
    Close as IconClose,
    Help as IconHelp,
    Add as IconAdd,
    Delete as IconDelete,
} from '@mui/icons-material';

import { I18n, Logo, ColorPicker, withWidth, type AdminConnection, type Width } from '@iobroker/gui-components';

import MessengerSelect from '../Components/MessengerSelect';
import { levelLabel } from '../Components/AlarmClassSelect';
import { LEVEL_COLORS, MESSAGE_LEVELS, type DefaultStringText, type EventListNative } from '../types';

const styles: Record<string, CSSProperties> = {
    tab: {
        width: '100%',
        minHeight: '100%',
    },
    input: {
        minWidth: 300,
        marginRight: 16,
        marginBottom: 16,
    },
    inputNarrowText: {
        minWidth: 300,
        marginRight: 16,
        marginTop: 6,
    },
    buttonDelete: {
        marginTop: 14,
    },
    inputNarrowColor: {
        minWidth: 300,
        marginRight: 16,
        marginTop: 0,
    },
    inputMessengers: {
        minWidth: 200,
        marginRight: 16,
        marginBottom: 16,
    },
    column: {
        display: 'inline-block',
        verticalAlign: 'top',
        marginRight: 20,
    },
    columnSettings: {
        width: 'calc(100% - 10px)',
    },
    buttonFormat: {
        marginTop: 20,
    },
    checkBoxLabel: {
        whiteSpace: 'nowrap',
    },
    heading: {
        fontWeight: 'bold',
    },
};

interface OptionsProps {
    common: ioBroker.InstanceCommon | null;
    native: EventListNative;
    instance: number;
    adapterName: string;
    onError?: (text: string) => void;
    onLoad?: (native: Record<string, any>) => void;
    onChange: (attr: string, value: any, cb?: () => void) => void;
    changed?: boolean;
    socket: AdminConnection;
    /** Provided by withWidth */
    width?: Width;
}

interface OptionsState {
    toast: string;
    isInstanceAlive: boolean;
    expanded: string[];
}

class Options extends Component<OptionsProps, OptionsState> {
    private readonly aliveId: string;

    constructor(props: OptionsProps) {
        super(props);

        let expanded: string[];
        try {
            expanded = JSON.parse(window.localStorage.getItem('eventlist.options.expanded') || '[]');
        } catch {
            expanded = [];
        }

        this.state = {
            toast: '',
            isInstanceAlive: false,
            expanded,
        };

        this.aliveId = `system.adapter.${this.props.adapterName}.${this.props.instance}.alive`;
    }

    componentDidMount(): void {
        void this.props.socket.subscribeState(this.aliveId, this.onAliveChanged);
    }

    componentWillUnmount(): void {
        this.props.socket.unsubscribeState(this.aliveId, this.onAliveChanged);
    }

    onAliveChanged = (id: string, state: ioBroker.State | null | undefined): void => {
        if (id === this.aliveId) {
            this.setState({ isInstanceAlive: !!state?.val });
        }
    };

    renderToast(): JSX.Element | null {
        if (!this.state.toast) {
            return null;
        }
        return (
            <Snackbar
                anchorOrigin={{
                    vertical: 'bottom',
                    horizontal: 'left',
                }}
                open
                autoHideDuration={6000}
                slotProps={{
                    content: { 'aria-describedby': 'message-id' },
                }}
                onClose={() => this.setState({ toast: '' })}
                message={<span id="message-id">{this.state.toast}</span>}
                action={[
                    <IconButton
                        key="close"
                        aria-label="Close"
                        color="inherit"
                        onClick={() => this.setState({ toast: '' })}
                    >
                        <IconClose />
                    </IconButton>,
                ]}
            />
        );
    }

    onToggle(id: string): void {
        const expanded = [...this.state.expanded];
        const pos = expanded.indexOf(id);
        if (pos !== -1) {
            expanded.splice(pos, 1);
        } else {
            expanded.push(id);
            expanded.sort();
        }
        window.localStorage.setItem('eventlist.options.expanded', JSON.stringify(expanded));
        this.setState({ expanded });
    }

    /** Modify a copy of `defaultStringTexts` and store it */
    updateStringTexts(modify: (texts: DefaultStringText[]) => void): void {
        const defaultStringTexts: DefaultStringText[] = this.props.native.defaultStringTexts
            ? JSON.parse(JSON.stringify(this.props.native.defaultStringTexts))
            : [];
        modify(defaultStringTexts);
        this.props.onChange('defaultStringTexts', defaultStringTexts);
    }

    renderStringTexts(): JSX.Element {
        return (
            <Accordion
                expanded={this.state.expanded.includes('state_string')}
                onChange={() => this.onToggle('state_string')}
            >
                <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                    <Typography style={styles.heading}>{I18n.t('String settings')}</Typography>
                    {this.state.expanded.includes('state_string') ? (
                        <Fab
                            size="small"
                            color="primary"
                            style={{ width: 36, height: 36, marginLeft: 8 }}
                            onClick={e => {
                                e.preventDefault();
                                e.stopPropagation();
                                this.updateStringTexts(texts => texts.push({ value: '', text: '', color: '#000000' }));
                            }}
                        >
                            <IconAdd />
                        </Fab>
                    ) : null}
                </AccordionSummary>
                <AccordionDetails style={{ display: 'block' }}>
                    {this.props.native.defaultStringTexts
                        ? this.props.native.defaultStringTexts.map((item, i) => (
                              <div
                                  key={i}
                                  style={{ display: 'flex', alignItems: 'center' }}
                              >
                                  <TextField
                                      variant="standard"
                                      label={I18n.t('For value')}
                                      style={styles.inputNarrowText}
                                      value={item.value}
                                      type="text"
                                      onChange={e => this.updateStringTexts(texts => (texts[i].value = e.target.value))}
                                      margin="normal"
                                  />
                                  <TextField
                                      variant="standard"
                                      label={I18n.t('Text for value')}
                                      style={styles.inputNarrowText}
                                      value={item.text}
                                      type="text"
                                      onChange={e => this.updateStringTexts(texts => (texts[i].text = e.target.value))}
                                      margin="normal"
                                  />
                                  <ColorPicker
                                      value={item.color}
                                      style={{
                                          ...styles.inputNarrowColor,
                                          width: 300,
                                          display: 'inline-block',
                                      }}
                                      label={I18n.t('Color for value')}
                                      onChange={color => this.updateStringTexts(texts => (texts[i].color = color))}
                                  />
                                  <IconButton
                                      style={styles.buttonDelete}
                                      title={I18n.t('Delete value')}
                                      color="secondary"
                                      onClick={() => this.updateStringTexts(texts => texts.splice(i, 1))}
                                  >
                                      <IconDelete />
                                  </IconButton>
                              </div>
                          ))
                        : null}
                </AccordionDetails>
            </Accordion>
        );
    }

    render(): JSX.Element {
        const narrowWidth = this.props.width === 'xs' || this.props.width === 'sm' || this.props.width === 'md';
        return (
            <form style={styles.tab}>
                <Logo
                    instance={this.props.instance}
                    common={this.props.common}
                    native={this.props.native}
                    onError={text => this.props.onError?.(text)}
                    onLoad={this.props.onLoad}
                />
                <div style={{ ...styles.column, ...styles.columnSettings }}>
                    <TextField
                        variant="standard"
                        label={I18n.t('Max list length')}
                        style={styles.input}
                        value={this.props.native.maxLength}
                        type="number"
                        slotProps={{
                            htmlInput: {
                                min: 1,
                                max: 9999,
                            },
                        }}
                        onChange={e => this.props.onChange('maxLength', e.target.value)}
                        margin="normal"
                    />
                    <br />
                    <TextField
                        variant="standard"
                        label={I18n.t('Date format')}
                        style={styles.input}
                        value={this.props.native.dateFormat}
                        type="text"
                        onChange={e => this.props.onChange('dateFormat', e.target.value)}
                        margin="normal"
                    />
                    <Button
                        color="grey"
                        variant="contained"
                        style={styles.buttonFormat}
                        onClick={() => window.open('https://momentjs.com/docs/#/displaying/format/', 'momentHelp')}
                        startIcon={<IconHelp />}
                    >
                        {I18n.t('Format description')}
                    </Button>
                    <br />
                    <TextField
                        variant="standard"
                        label={I18n.t('Show absolute time after seconds')}
                        style={styles.input}
                        value={this.props.native.relativeTime}
                        type="number"
                        slotProps={{
                            htmlInput: {
                                min: 0,
                                max: 140000,
                            },
                        }}
                        onChange={e => this.props.onChange('relativeTime', e.target.value)}
                        helperText={I18n.t(
                            'All older entries will be shown with absolute time, newer with relative time',
                        )}
                        margin="normal"
                    />
                    {narrowWidth && <br />}
                    <FormControlLabel
                        sx={{
                            '& .MuiFormControlLabel-label': styles.checkBoxLabel,
                        }}
                        control={
                            <Checkbox
                                checked={this.props.native.stateId === undefined ? true : this.props.native.stateId}
                                onChange={e => this.props.onChange('stateId', e.target.checked)}
                            />
                        }
                        label={I18n.t('Show state ID in the list')}
                    />
                    {narrowWidth && <br />}
                    <FormControlLabel
                        sx={{
                            '& .MuiFormControlLabel-label': styles.checkBoxLabel,
                        }}
                        control={
                            <Checkbox
                                checked={this.props.native.icons || false}
                                onChange={e => this.props.onChange('icons', e.target.checked)}
                            />
                        }
                        label={I18n.t('Show icons in the list')}
                    />
                    {narrowWidth && <br />}
                    <FormControlLabel
                        sx={{
                            '& .MuiFormControlLabel-label': styles.checkBoxLabel,
                        }}
                        control={
                            <Checkbox
                                checked={this.props.native.duration || false}
                                onChange={e => this.props.onChange('duration', e.target.checked)}
                            />
                        }
                        label={I18n.t('Show duration in the list')}
                    />
                    <br />
                    <FormControlLabel
                        sx={{
                            '& .MuiFormControlLabel-label': styles.checkBoxLabel,
                        }}
                        control={
                            <Checkbox
                                checked={this.props.native.deleteAlarmsByDisable || false}
                                onChange={e => this.props.onChange('deleteAlarmsByDisable', e.target.checked)}
                            />
                        }
                        label={I18n.t('Remove alarm events from list by the alarm mode deactivating')}
                    />

                    <Accordion
                        expanded={this.state.expanded.includes('state_boolean')}
                        onChange={() => this.onToggle('state_boolean')}
                    >
                        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                            <Typography style={styles.heading}>{I18n.t('Boolean settings')}</Typography>
                        </AccordionSummary>
                        <AccordionDetails style={{ display: 'block' }}>
                            <TextField
                                variant="standard"
                                label={I18n.t('Default event text for boolean')}
                                style={styles.input}
                                value={this.props.native.defaultBooleanText}
                                type="text"
                                onChange={e => this.props.onChange('defaultBooleanText', e.target.value)}
                                margin="normal"
                                helperText={I18n.t(
                                    'You can use patterns: %s - value, %u - unit, %n - name, %t - time, %d - duration, %o - previous value',
                                )}
                            />
                            <br />
                            <TextField
                                variant="standard"
                                label={I18n.t('Default text by TRUE')}
                                style={styles.input}
                                value={this.props.native.defaultBooleanTextTrue}
                                type="text"
                                onChange={e => this.props.onChange('defaultBooleanTextTrue', e.target.value)}
                                margin="normal"
                            />
                            {narrowWidth && <br />}
                            <TextField
                                variant="standard"
                                label={I18n.t('Default text by FALSE')}
                                style={styles.input}
                                value={this.props.native.defaultBooleanTextFalse}
                                type="text"
                                onChange={e => this.props.onChange('defaultBooleanTextFalse', e.target.value)}
                                margin="normal"
                            />
                            <br />
                            <ColorPicker
                                value={this.props.native.defaultBooleanColorTrue}
                                style={{ ...styles.input, width: 300, display: 'inline-block', marginRight: 16 }}
                                label={I18n.t('Default color by TRUE')}
                                onChange={color => this.props.onChange('defaultBooleanColorTrue', color)}
                            />
                            {narrowWidth && <br />}
                            <ColorPicker
                                value={this.props.native.defaultBooleanColorFalse}
                                style={{ ...styles.input, width: 300, display: 'inline-block' }}
                                label={I18n.t('Default color by FALSE')}
                                onChange={color => this.props.onChange('defaultBooleanColorFalse', color)}
                            />
                        </AccordionDetails>
                    </Accordion>

                    {this.renderStringTexts()}

                    <TextField
                        variant="standard"
                        label={I18n.t('Default event text for non boolean states')}
                        style={styles.input}
                        value={this.props.native.defaultNonBooleanText}
                        type="text"
                        onChange={e => this.props.onChange('defaultNonBooleanText', e.target.value)}
                        margin="normal"
                        helperText={I18n.t(
                            'You can use patterns: %s - value, %u - unit, %n - name, %t - time, %d - duration, %o - previous value',
                        )}
                    />
                    <br />
                    <FormControl
                        variant="standard"
                        style={styles.input}
                    >
                        <InputLabel>{I18n.t('Language')}</InputLabel>
                        <Select
                            variant="standard"
                            value={this.props.native.language || 'system'}
                            onChange={(e: SelectChangeEvent<string>) =>
                                this.props.onChange('language', e.target.value === 'system' ? '' : e.target.value)
                            }
                        >
                            <MenuItem value="system">{I18n.t('System language')}</MenuItem>
                            <MenuItem value="en">English</MenuItem>
                            <MenuItem value="de">Deutsch</MenuItem>
                            <MenuItem value="ru">русский</MenuItem>
                            <MenuItem value="pt">Portugues</MenuItem>
                            <MenuItem value="nl">Nederlands</MenuItem>
                            <MenuItem value="fr">français</MenuItem>
                            <MenuItem value="it">Italiano</MenuItem>
                            <MenuItem value="es">Espanol</MenuItem>
                            <MenuItem value="pl">Polski</MenuItem>
                            <MenuItem value="zh-cn">简体中文</MenuItem>
                        </Select>
                    </FormControl>
                    <Accordion
                        expanded={this.state.expanded.includes('state_messengers')}
                        onChange={() => this.onToggle('state_messengers')}
                    >
                        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                            <Typography style={styles.heading}>{I18n.t("Default messenger's settings")}</Typography>
                        </AccordionSummary>
                        <AccordionDetails style={{ display: 'block' }}>
                            <MessengerSelect
                                label={I18n.t('Telegram')}
                                adapterName="telegram"
                                style={styles.inputMessengers}
                                selected={this.props.native.defaultTelegram}
                                onChange={values => this.props.onChange('defaultTelegram', values)}
                                socket={this.props.socket}
                            />
                            {this.props.native.defaultTelegram?.length ? (
                                <FormControlLabel
                                    control={
                                        <Checkbox
                                            checked={!!this.props.native.defaultTelegramSilent}
                                            onChange={e =>
                                                this.props.onChange('defaultTelegramSilent', e.target.checked)
                                            }
                                        />
                                    }
                                    label={I18n.t('Send telegram silently')}
                                />
                            ) : null}
                            {narrowWidth && <br />}
                            <MessengerSelect
                                label={I18n.t('WhatsApp-CMB')}
                                adapterName="whatsapp-cmb"
                                style={styles.inputMessengers}
                                selected={this.props.native.defaultWhatsAppCMB}
                                onChange={values => this.props.onChange('defaultWhatsAppCMB', values)}
                                socket={this.props.socket}
                            />
                            {narrowWidth && <br />}
                            <MessengerSelect
                                label={I18n.t('Pushover')}
                                adapterName="pushover"
                                style={styles.inputMessengers}
                                selected={this.props.native.defaultPushover}
                                onChange={values => this.props.onChange('defaultPushover', values)}
                                socket={this.props.socket}
                            />
                        </AccordionDetails>
                    </Accordion>

                    <Accordion
                        expanded={this.state.expanded.includes('state_messages')}
                        onChange={() => this.onToggle('state_messages')}
                    >
                        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                            <Typography style={styles.heading}>{I18n.t('Message settings')}</Typography>
                        </AccordionSummary>
                        <AccordionDetails style={{ display: 'block' }}>
                            <FormControl
                                variant="standard"
                                style={styles.input}
                            >
                                <InputLabel shrink>{I18n.t('Horn from level')}</InputLabel>
                                <Select
                                    variant="standard"
                                    displayEmpty
                                    value={this.props.native.hornLevel || ''}
                                    onChange={(e: SelectChangeEvent<string>) =>
                                        this.props.onChange('hornLevel', e.target.value)
                                    }
                                >
                                    <MenuItem value="">
                                        <em>{I18n.t('No horn')}</em>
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
                                <FormHelperText>
                                    {I18n.t('The horn stays on while an unacknowledged message of this level stands')}
                                </FormHelperText>
                            </FormControl>
                            {narrowWidth && <br />}
                            <TextField
                                variant="standard"
                                label={I18n.t('Flapping from transitions')}
                                style={styles.input}
                                type="number"
                                slotProps={{ htmlInput: { min: 0 } }}
                                value={this.props.native.flappingCount ?? 10}
                                helperText={I18n.t('0 switches the flapping protection off')}
                                onChange={e => this.props.onChange('flappingCount', parseInt(e.target.value, 10) || 0)}
                            />
                            {narrowWidth && <br />}
                            <TextField
                                variant="standard"
                                label={I18n.t('Flapping window in minutes')}
                                style={styles.input}
                                type="number"
                                slotProps={{ htmlInput: { min: 0 } }}
                                value={this.props.native.flappingInterval ?? 5}
                                helperText={I18n.t('Within this time the transitions are counted')}
                                onChange={e => this.props.onChange('flappingInterval', parseFloat(e.target.value) || 0)}
                            />
                            {narrowWidth && <br />}
                            <TextField
                                variant="standard"
                                label={I18n.t('Suppression in minutes')}
                                style={styles.input}
                                type="number"
                                slotProps={{ htmlInput: { min: 1 } }}
                                value={this.props.native.suppressDefault ?? 60}
                                helperText={I18n.t('Used if the suppression brings no duration of its own')}
                                onChange={e => this.props.onChange('suppressDefault', parseFloat(e.target.value) || 0)}
                            />
                            {narrowWidth && <br />}
                            <TextField
                                variant="standard"
                                label={I18n.t('Alarm cycles in the journal')}
                                style={styles.input}
                                type="number"
                                slotProps={{ htmlInput: { min: 0 } }}
                                value={this.props.native.journalLength ?? 1000}
                                helperText={I18n.t('One entry per alarm cycle. 0 switches the journal off.')}
                                onChange={e => this.props.onChange('journalLength', parseInt(e.target.value, 10) || 0)}
                            />
                            {narrowWidth && <br />}
                            <FormControlLabel
                                style={styles.input}
                                control={
                                    <Checkbox
                                        checked={!!this.props.native.journalArchive}
                                        onChange={e => this.props.onChange('journalArchive', e.target.checked)}
                                    />
                                }
                                label={I18n.t('Archive the journal monthly')}
                            />
                            <FormHelperText style={{ marginTop: -4 }}>
                                {I18n.t(
                                    'Closed cycles are kept in one file per month, so the history does not end at the length above',
                                )}
                            </FormHelperText>
                        </AccordionDetails>
                    </Accordion>
                </div>
                {this.renderToast()}
            </form>
        );
    }
}

export default withWidth()(Options) as unknown as ComponentType<Omit<OptionsProps, 'width'>>;
