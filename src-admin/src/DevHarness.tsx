/**
 * A page that renders single components of the GUI without an ioBroker behind them.
 *
 * The admin runs somewhere else, so a change in a dialog can only be seen by mounting the component
 * on the vite dev server: `npm run start -- --open /harness.html` inside `src-admin`.
 *
 * It is a development aid and is not part of the build - `vite build` only takes `index.html`.
 */
import React, { Component, createRef, type JSX } from 'react';
import { createRoot } from 'react-dom/client';

import { CssBaseline, Box } from '@mui/material';
import { ThemeProvider, StyledEngineProvider, type Theme } from '@mui/material/styles';

import { I18n, Theme as getTheme, type AdminConnection, type IobTheme } from '@iobroker/gui-components';

import './index.css';
import AlarmClasses from './Tabs/AlarmClasses';
import TabList from './Tabs/List';
import TabMessages from './Tabs/Messages';
import TabJournal from './Tabs/Journal';
import CollapsibleSection from './Components/CollapsibleSection';
import Splitter from './Components/Splitter';
import type { EventListNative } from './types';
import de from './i18n/de.json';
import en from './i18n/en.json';

I18n.extendTranslations(en, 'en');
I18n.extendTranslations(de, 'de');
I18n.setLanguage('de');

const theme = getTheme('dark') as unknown as IobTheme & Theme;

const STATE_ID = 'system.adapter.admin.0.memHeapTotal';

/** A few lines of an event list, the way the adapter writes them */
const EVENTS = [
    {
        _id: Date.now() - 5000,
        ts: 'vor ein paar Sekunden',
        event: 'Speicher zu hoch - gekommen',
        val: '150,92MB',
        duration: '8 ms',
        id: STATE_ID,
        level: 'alarm',
        _style: { color: '#D9601A' },
    },
    {
        _id: Date.now() - 20000,
        ts: 'vor ein paar Sekunden',
        event: 'Speicher zu hoch - gegangen',
        val: '150,42MB',
        duration: '14 Sek.',
        id: STATE_ID,
        level: 'alarm',
        _style: { color: '#D9601A' },
    },
    {
        _id: Date.now() - 40000,
        ts: 'vor einer Minute',
        event: 'Fatal Speicher - gekommen',
        val: '226,94MB',
        duration: '30 Sek.',
        id: STATE_ID,
        level: 'fatal',
        _style: { color: '#B3122B' },
    },
    {
        _id: Date.now() - 60000,
        ts: 'vor einer Minute',
        event: 'Fatal Speicher - quittiert',
        val: '226,94MB',
        duration: '30 Sek.',
        id: STATE_ID,
        level: 'fatal',
        _style: { color: '#B3122B' },
    },
    {
        _id: Date.now() - 200000,
        ts: 'vor 3 Minuten',
        event: 'Das Gerät admin.0 total Size of the Heap hat Zustand auf 118,29MB geändert',
        val: '118,29MB',
        duration: '2 Min.',
        id: STATE_ID,
    },
];

/** The raw list carries the level and the transition, the formatted one of an older adapter does not */
const TRANSITIONS = ['came', 'gone', 'came', 'ack', undefined];
const RAW_EVENTS = EVENTS.map((item, i) => ({
    ts: item._id,
    id: STATE_ID,
    level: item.level,
    transition: TRANSITIONS[i],
}));

/** One standing message whose state has moved on since it came */
const MESSAGES = [
    {
        id: STATE_ID,
        level: 'alarm',
        alarmClass: 'speicherverbrauch_hoch',
        alarmName: 'Speicherverbrauch hoch',
        severity: 700,
        text: 'Speicher zu hoch',
        state: 'K',
        active: true,
        acked: false,
        requiresAck: true,
        ackable: true,
        ts: Date.now() - 5100000,
        lastTs: Date.now() - 60000,
        count: 1,
        priority: 50,
        stateId: STATE_ID,
        val: 160.72,
        unit: 'MB',
        color: '#D9601A',
        group: 'Speicher',
    },
    {
        id: `${STATE_ID}#fatal`,
        level: 'fatal',
        alarmClass: 'fatal.normal',
        alarmName: 'Fatal Speicher',
        severity: 900,
        text: 'Speicher kritisch',
        state: 'KQ',
        active: true,
        acked: true,
        requiresAck: true,
        ackable: false,
        ts: Date.now() - 7200000,
        lastTs: Date.now() - 7200000,
        ackTs: Date.now() - 7000000,
        ackUser: 'ben',
        count: 3,
        priority: 90,
        stateId: STATE_ID,
        val: 226.94,
        unit: 'MB',
        color: '#B3122B',
        group: 'Speicher',
    },
];

/** Two alarm cycles: one closed, one still open */
const JOURNAL = [
    {
        id: `${STATE_ID}#1`,
        messageId: STATE_ID,
        stateId: STATE_ID,
        alarmName: 'Fatal Speicher',
        level: 'fatal',
        severity: 900,
        text: 'Speicher kritisch',
        state: 'CLOSED',
        activatedAt: Date.now() - 86400000,
        acknowledgedAt: Date.now() - 86000000,
        ackUser: 'ben',
        clearedAt: Date.now() - 85000000,
        closedAt: Date.now() - 85000000,
        count: 3,
        val: 240.5,
        unit: 'MB',
    },
    {
        id: `${STATE_ID}#2`,
        messageId: STATE_ID,
        stateId: STATE_ID,
        alarmName: 'Speicherverbrauch hoch',
        level: 'alarm',
        severity: 700,
        text: 'Speicher zu hoch',
        state: 'ACTIVE',
        activatedAt: Date.now() - 5100000,
        count: 1,
        val: 160.72,
        unit: 'MB',
    },
];

/** Enough of a socket for the components on this page: no ioBroker is behind it */
const socket = {
    getObjectViewCustom: () => Promise.resolve({}),
    getObject: (id: string) =>
        Promise.resolve(
            id === STATE_ID
                ? ({ _id: id, common: { name: 'admin.0 total Size of the Heap' }, type: 'state' } as ioBroker.Object)
                : null,
        ),
    setObject: () => Promise.resolve(),
    getSystemConfig: () => Promise.resolve({ common: { isFloatComma: true } }),
    getState: (id: string) => {
        if (id.endsWith('.alive')) {
            return Promise.resolve({ val: true } as ioBroker.State);
        }
        if (id.endsWith('.eventJSONList')) {
            return Promise.resolve({ val: JSON.stringify(EVENTS) } as ioBroker.State);
        }
        if (id.endsWith('.eventListRaw')) {
            return Promise.resolve({ val: JSON.stringify(RAW_EVENTS) } as ioBroker.State);
        }
        if (id.endsWith('.eventCount')) {
            return Promise.resolve({ val: EVENTS.length } as ioBroker.State);
        }
        if (id.endsWith('.messages.journal')) {
            return Promise.resolve({ val: JSON.stringify(JOURNAL) } as ioBroker.State);
        }
        if (id.endsWith('.messages.list')) {
            return Promise.resolve({ val: JSON.stringify(MESSAGES) } as ioBroker.State);
        }
        if (id === STATE_ID) {
            return Promise.resolve({ val: 179 } as ioBroker.State);
        }
        return Promise.resolve(null);
    },
    sendTo: (_instance: string, command: string, data: Record<string, unknown>) => {
        if (command === 'journal') {
            // one month older than the state knows about: this is what the archive brings
            return Promise.resolve([
                {
                    ...JOURNAL[0],
                    id: `${STATE_ID}#archived`,
                    text: 'Speicher kritisch (archiviert)',
                    activatedAt: Date.now() - 40 * 86400000,
                    acknowledgedAt: Date.now() - 40 * 86400000 + 60000,
                    clearedAt: Date.now() - 40 * 86400000 + 300000,
                    closedAt: Date.now() - 40 * 86400000 + 300000,
                },
                ...JOURNAL,
            ]);
        }
        if (command === 'journalCsv') {
            const ids = (data?.ids as string[]) || [];
            return Promise.resolve({
                csv: ['Gekommen um;Meldung', ...ids.map(id => `2026-09-06T10:00:00.000Z;${id}`)].join('\n'),
                fileName: 'alarm-journal-2026-09-06.csv',
                count: ids.length,
            });
        }
        return Promise.resolve(null);
    },
    subscribeState: (id: string, cb: (id: string, state: ioBroker.State | null) => void) => {
        if (id === STATE_ID) {
            setTimeout(() => cb(id, { val: 179 } as ioBroker.State), 100);
        }
        return Promise.resolve();
    },
    unsubscribeState: () => {},
} as unknown as AdminConnection;

/** Which component the page shows: `?view=list` or the alarm classes */
const view = new URLSearchParams(window.location.search).get('view') || 'classes';

const SECTION_NAMES = ['list', 'messages', 'journal'] as const;
type SectionName = (typeof SECTION_NAMES)[number];

interface HarnessState {
    native: EventListNative;
    sections: { list: boolean; messages: boolean; journal: boolean; weights: Record<SectionName, number> };
}

const TITLES: Record<SectionName, string> = {
    list: 'Event list',
    messages: 'Standing messages',
    journal: 'Alarm journal',
};

class Harness extends Component<object, HarnessState> {
    private readonly stackRef = createRef<HTMLDivElement>();

    constructor(props: object) {
        super(props);
        this.state = {
            native: {
                alarmClasses: [],
                stateId: true,
                icons: true,
                duration: true,
                journalArchive: true,
            } as unknown as EventListNative,
            sections: {
                list: true,
                messages: true,
                journal: true,
                weights: { list: 45, messages: 30, journal: 25 },
            },
        };
    }

    /** The same way the admin writes a value: only a real change updates the state */
    onChange = (attr: string, value: unknown): void => {
        const native = JSON.parse(JSON.stringify(this.state.native)) as Record<string, unknown>;
        if (JSON.stringify(native[attr]) === JSON.stringify(value)) {
            return;
        }
        native[attr] = value;
        console.log('[harness] onChange', attr, JSON.stringify(value));
        this.setState({ native: native as unknown as EventListNative });
    };

    renderList(): JSX.Element {
        return (
            <TabList
                key="list"
                imagePrefix="../.."
                isWeb={false}
                editEnabled
                showEditButton={false}
                themeName="dark"
                themeType="dark"
                theme={theme}
                socket={socket}
                native={this.state.native}
                onError={text => console.error(text)}
                instance={0}
                adapterName="eventlist"
                name="My custom name"
            />
        );
    }

    /** The share of the height every open section gets, in percent */
    sectionShares(): Record<SectionName, number> {
        const { weights } = this.state.sections;
        const total = SECTION_NAMES.reduce(
            (sum, name) => sum + (this.state.sections[name] ? weights[name] || 0 : 0),
            0,
        );

        const shares = { list: 0, messages: 0, journal: 0 };
        for (const name of SECTION_NAMES) {
            shares[name] = this.state.sections[name] && total ? ((weights[name] || 0) / total) * 100 : 0;
        }
        return shares;
    }

    /** The open section over this one, if there is one */
    openAbove(name: SectionName): SectionName | null {
        let above: SectionName | null = null;
        for (const other of SECTION_NAMES) {
            if (other === name) {
                return above;
            }
            if (this.state.sections[other]) {
                above = other;
            }
        }
        return above;
    }

    /** What the upper section gains, the lower one loses */
    setShare(above: SectionName, below: SectionName, share: number): void {
        const shares = this.sectionShares();
        const pair = shares[above] + shares[below];
        const weights = { ...this.state.sections.weights };

        if (pair > 0) {
            const stored = weights[above] + weights[below];
            weights[above] = Math.round((share / pair) * stored * 100) / 100;
            weights[below] = Math.round((stored - weights[above]) * 100) / 100;
        }

        this.setState({ sections: { ...this.state.sections, weights } });
    }

    /** What one of the three sections shows */
    renderSection(name: SectionName): JSX.Element {
        if (name === 'list') {
            return this.renderList();
        }
        if (name === 'messages') {
            return (
                <TabMessages
                    socket={socket}
                    native={this.state.native}
                    instance={0}
                    adapterName="eventlist"
                    imagePrefix="../.."
                />
            );
        }
        return (
            <TabJournal
                socket={socket}
                native={this.state.native}
                instance={0}
                adapterName="eventlist"
            />
        );
    }

    render(): JSX.Element {
        return (
            <StyledEngineProvider injectFirst>
                <ThemeProvider theme={theme}>
                    <CssBaseline />
                    <Box style={{ height: '100vh', overflow: 'auto', background: theme.palette.background.default }}>
                        {view === 'tab' ? (
                            <div
                                ref={this.stackRef}
                                style={{
                                    height: '100%',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 4,
                                    minHeight: 0,
                                }}
                            >
                                {SECTION_NAMES.map(name => {
                                    const shares = this.sectionShares();
                                    const open = this.state.sections[name];
                                    const above = this.openAbove(name);

                                    return (
                                        <React.Fragment key={name}>
                                            {open && above ? (
                                                <Splitter
                                                    containerRef={this.stackRef}
                                                    ratio={shares[above]}
                                                    min={10}
                                                    max={shares[above] + shares[name] - 10}
                                                    onRatio={value => this.setShare(above, name, value)}
                                                />
                                            ) : null}
                                            <CollapsibleSection
                                                title={I18n.t(TITLES[name])}
                                                open={open}
                                                grow={shares[name] || 1}
                                                onToggle={() =>
                                                    this.setState({
                                                        sections: { ...this.state.sections, [name]: !open },
                                                    })
                                                }
                                            >
                                                {this.renderSection(name)}
                                            </CollapsibleSection>
                                        </React.Fragment>
                                    );
                                })}
                            </div>
                        ) : view === 'list' ? (
                            <TabList
                                key="list"
                                imagePrefix="../.."
                                isWeb={false}
                                editEnabled
                                showEditButton={false}
                                themeName="dark"
                                themeType="dark"
                                theme={theme}
                                socket={socket}
                                native={this.state.native}
                                onError={text => console.error(text)}
                                instance={0}
                                adapterName="eventlist"
                                name="My custom name"
                            />
                        ) : (
                            <AlarmClasses
                                native={this.state.native}
                                socket={socket}
                                adapterName="eventlist"
                                instance={0}
                                onChange={(attr, value) => this.onChange(attr, value)}
                            />
                        )}
                    </Box>
                </ThemeProvider>
            </StyledEngineProvider>
        );
    }
}

const container = document.getElementById('root');
if (container) {
    createRoot(container).render(<Harness />);
}
