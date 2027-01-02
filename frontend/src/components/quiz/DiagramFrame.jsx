import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useMediaQuery from '../../hooks/useMediaQuery';
import diagramStyles from './quizDiagramStyles';

const MIN_HEIGHT = 40;
const WIDE_SVG_PX = 520;
const READABLE_PX = 9;

// The narrowest width at which the drawing's smallest label is still readable.
const readableWidth = (svg) => {
    const viewWidth = Number(svg.getAttribute?.('viewBox')?.trim().split(/[\s,]+/)[2]);
    if (!viewWidth) return WIDE_SVG_PX;
    const sizes = Array.from(svg.querySelectorAll('[font-size]'), (el) => parseFloat(el.getAttribute('font-size'))).filter(Boolean);
    const smallest = sizes.length ? Math.min(...sizes) : 12;
    return Math.min(WIDE_SVG_PX, Math.ceil((viewWidth * READABLE_PX) / smallest));
};

const buildDocument = (html, phone) =>
    `<!doctype html><html><head><meta charset="utf-8"><style>${diagramStyles}</style>` +
    '<style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}</style>' +
    `</head><body${phone ? ' class="quiz-phone"' : ''}>${html}</body></html>`;

/**
 * Renders quiz diagram markup in a sandboxed iframe. No scripts run (sandbox lacks allow-scripts);
 * allow-same-origin is only there so the parent can measure the content and size the frame to it.
 */
const DiagramFrame = ({ html, title = 'Diagram' }) => {
    const frameRef = useRef(null);
    const observerRef = useRef(null);
    const [height, setHeight] = useState(MIN_HEIGHT);
    const [minWidth, setMinWidth] = useState(0);
    const [more, setMore] = useState(false);
    const scrollRef = useRef(null);
    const phone = useMediaQuery('(max-width: 800px)');
    const srcDoc = useMemo(() => (html ? buildDocument(html, phone) : ''), [html, phone]);

    const updateMore = useCallback(() => {
        const box = scrollRef.current;
        if (box) setMore(box.scrollWidth - box.clientWidth - box.scrollLeft > 2);
    }, []);

    useEffect(() => {
        if (phone) updateMore();
    }, [phone, minWidth, height, updateMore]);

    const disconnect = useCallback(() => {
        observerRef.current?.disconnect();
        observerRef.current = null;
    }, []);

    const measure = useCallback(() => {
        const body = frameRef.current?.contentDocument?.body;
        if (!body) return;
        const next = Math.max(MIN_HEIGHT, Math.ceil(body.getBoundingClientRect().height || body.scrollHeight || 0));
        setHeight((current) => (current === next ? current : next));
    }, []);

    const handleLoad = useCallback(() => {
        disconnect();
        measure();
        // Fixed-viewBox drawings fit the screen while their text stays readable, else they scroll inside the frame.
        const svg = frameRef.current?.contentDocument?.querySelector?.('svg[viewBox]');
        setMinWidth(svg ? readableWidth(svg) : 0);
        const body = frameRef.current?.contentDocument?.body;
        if (body && typeof ResizeObserver !== 'undefined') {
            observerRef.current = new ResizeObserver(measure);
            observerRef.current.observe(body);
        }
    }, [disconnect, measure]);

    useEffect(() => disconnect, [disconnect]);

    if (!html) return null;

    const frame = (
        <iframe
            ref={frameRef}
            className="quiz-diagram-frame"
            title={title}
            sandbox="allow-same-origin"
            srcDoc={srcDoc}
            onLoad={handleLoad}
            style={{ height, width: phone && minWidth ? `max(100%, ${minWidth}px)` : '100%', border: 0, display: 'block' }}
        />
    );

    if (!phone) return frame;
    // The fade tells the reader the drawing continues to the right; it goes at the end of the scroll.
    return (
        <div style={{ position: 'relative' }}>
            <div ref={scrollRef} style={{ overflowX: 'auto' }} onScroll={updateMore}>{frame}</div>
            <div
                aria-hidden="true"
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    color: 'var(--text-secondary)',
                    fontSize: '1.5rem',
                    position: 'absolute',
                    top: 0,
                    right: 0,
                    bottom: 0,
                    width: 32,
                    pointerEvents: 'none',
                    background: 'linear-gradient(to right, transparent, var(--bg-primary) 75%)',
                    opacity: more ? 1 : 0,
                    transition: 'opacity 0.15s',
                }}
            >
                ›
            </div>
        </div>
    );
};

export default DiagramFrame;
