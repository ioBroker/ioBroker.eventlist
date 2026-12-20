import React, { Component, type JSX } from 'react';

import { Box, Button, IconButton } from '@mui/material';
import { Close as CloseIcon, InfoOutlined as InfoIcon } from '@mui/icons-material';

import { I18n, InfoBox } from '@iobroker/gui-components';

interface ClosableInfoProps {
    /** Where the decision of the user is remembered, one key per box */
    storeId: string;
    /** The lines of the explanation, every one of them a translation key */
    lines: string[];
}

interface ClosableInfoState {
    closed: boolean;
}

/**
 * An explanation the user can close, and open again through a small button.
 *
 * It does not use the `closeable` mode of `InfoBox`: that one measures itself in a
 * `requestAnimationFrame` and calls `forceUpdate` whenever its width has changed. As soon as a MUI
 * popover opens next to it - the colour picker, a dropdown - the layout shifts, the measurement
 * starts again, and the page turns in circles until React gives up with "Maximum update depth
 * exceeded". So the box is rendered in its plain form here, and the closing is done in this file.
 */
export default class ClosableInfo extends Component<ClosableInfoProps, ClosableInfoState> {
    constructor(props: ClosableInfoProps) {
        super(props);

        let closed = false;
        try {
            closed = window.localStorage.getItem(props.storeId) === 'true';
        } catch {
            // a browser that forbids the storage only means the box is shown
        }

        this.state = { closed };
    }

    setClosed(closed: boolean): void {
        try {
            if (closed) {
                window.localStorage.setItem(this.props.storeId, 'true');
            } else {
                window.localStorage.removeItem(this.props.storeId);
            }
        } catch {
            // it stays a decision for this view then
        }
        this.setState({ closed });
    }

    render(): JSX.Element {
        if (this.state.closed) {
            return (
                <Button
                    size="small"
                    color="grey"
                    startIcon={<InfoIcon />}
                    onClick={() => this.setClosed(false)}
                >
                    {I18n.t('How it works')}
                </Button>
            );
        }

        return (
            <Box style={{ position: 'relative' }}>
                <InfoBox
                    type="info"
                    iconPosition="top"
                >
                    {this.props.lines.map((line, i) => (
                        <span key={line}>
                            {i ? <br /> : null}
                            {I18n.t(line)}
                        </span>
                    ))}
                </InfoBox>
                <IconButton
                    size="small"
                    title={I18n.t('ra_Close')}
                    style={{ position: 'absolute', top: 2, right: 2 }}
                    onClick={() => this.setClosed(true)}
                >
                    <CloseIcon fontSize="small" />
                </IconButton>
            </Box>
        );
    }
}
