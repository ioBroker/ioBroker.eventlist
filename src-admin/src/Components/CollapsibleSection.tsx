import React, { Component, type JSX } from 'react';

import { Box, Typography } from '@mui/material';
import { ExpandLess as ExpandLessIcon, ExpandMore as ExpandMoreIcon } from '@mui/icons-material';

interface CollapsibleSectionProps {
    title: string;
    open: boolean;
    /** How much of the free height this section takes when it is open */
    grow: number;
    onToggle: () => void;
    children: JSX.Element | null;
}

/**
 * One part of a view that can be folded away, with a header that says what it is.
 *
 * Folded away it only keeps its header, so the other part gets the whole height.
 */
export default class CollapsibleSection extends Component<CollapsibleSectionProps> {
    render(): JSX.Element {
        return (
            <>
                <Box
                    sx={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 1,
                        px: 1,
                        py: '2px',
                        cursor: 'pointer',
                        borderRadius: 1,
                        flex: 'none',
                        backgroundColor: 'action.hover',
                        '&:hover': { backgroundColor: 'action.selected' },
                    }}
                    onClick={() => this.props.onToggle()}
                >
                    {this.props.open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                    <Typography variant="subtitle2">{this.props.title}</Typography>
                </Box>
                {this.props.open ? (
                    <div style={{ flex: this.props.grow, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                        {this.props.children}
                    </div>
                ) : null}
            </>
        );
    }
}
