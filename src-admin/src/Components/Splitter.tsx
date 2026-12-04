import React, { Component, type JSX, type RefObject } from 'react';

import { Box } from '@mui/material';

interface SplitterProps {
    /** The box the two parts live in, it gives the height the ratio is measured against */
    containerRef: RefObject<HTMLDivElement | null>;
    /** Share of the height the upper part has, in percent */
    ratio: number;
    /** Called while dragging, and once more at the end so the value can be stored */
    onRatio: (ratio: number, done: boolean) => void;
    /** How small a part may become, in percent */
    min?: number;
    /** How large the upper part may become, in percent. Without it the lower part keeps `min`. */
    max?: number;
}

/**
 * The line between two parts of a view, to be dragged with the mouse or the finger.
 *
 * It only reports the new ratio; who owns the two parts decides what to do with it.
 */
export default class Splitter extends Component<SplitterProps> {
    /** Where the drag started: the position of the pointer and the ratio at that moment */
    private start: { y: number; ratio: number } | null = null;

    componentWillUnmount(): void {
        this.stop();
    }

    /** The ratio the pointer points at now, kept inside the limits */
    private ratioAt(y: number): number | null {
        const height = this.props.containerRef.current?.clientHeight;
        if (!this.start || !height || height < 60) {
            return null;
        }

        const min = this.props.min ?? 15;
        const max = this.props.max ?? 100 - min;
        const moved = ((y - this.start.y) / height) * 100;

        // a line between two of three parts may only take from its own neighbour
        return Math.min(Math.max(max, min), Math.max(min, this.start.ratio + moved));
    }

    private readonly onMouseMove = (e: MouseEvent): void => {
        const ratio = this.ratioAt(e.clientY);
        if (ratio !== null) {
            this.props.onRatio(ratio, false);
        }
    };

    private readonly onTouchMove = (e: TouchEvent): void => {
        const ratio = e.touches.length ? this.ratioAt(e.touches[0].clientY) : null;
        if (ratio !== null) {
            e.preventDefault();
            this.props.onRatio(ratio, false);
        }
    };

    private readonly onEnd = (): void => {
        this.props.onRatio(this.props.ratio, true);
        this.stop();
    };

    private begin(y: number): void {
        this.start = { y, ratio: this.props.ratio };
        window.addEventListener('mousemove', this.onMouseMove);
        window.addEventListener('mouseup', this.onEnd);
        window.addEventListener('touchmove', this.onTouchMove, { passive: false });
        window.addEventListener('touchend', this.onEnd);
    }

    private stop(): void {
        if (!this.start) {
            return;
        }
        this.start = null;
        window.removeEventListener('mousemove', this.onMouseMove);
        window.removeEventListener('mouseup', this.onEnd);
        window.removeEventListener('touchmove', this.onTouchMove);
        window.removeEventListener('touchend', this.onEnd);
    }

    render(): JSX.Element {
        return (
            <Box
                sx={{
                    flex: 'none',
                    height: 8,
                    cursor: 'row-resize',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    // the line itself is thin, the grip around it is not
                    '&::before': {
                        content: '""',
                        display: 'block',
                        width: 60,
                        height: 3,
                        borderRadius: 2,
                        backgroundColor: 'divider',
                        transition: 'background-color 0.15s',
                    },
                    '&:hover::before': { backgroundColor: 'primary.main' },
                }}
                onMouseDown={e => {
                    e.preventDefault();
                    this.begin(e.clientY);
                }}
                onTouchStart={e => this.begin(e.touches[0].clientY)}
            />
        );
    }
}
