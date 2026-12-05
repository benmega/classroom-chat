import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useMediaQuery from '../../hooks/useMediaQuery';
import diagramStyles from './quizDiagramStyles';

const MIN_HEIGHT = 40;
const WIDE_SVG_PX = 520;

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
    const [wide, setWide] = useState(false);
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
    }, [phone, wide, height, updateMore]);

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
        // Fixed-viewBox drawings shrink to unreadable text on a phone: give them room and scroll inside the frame.
        setWide(Boolean(frameRef.current?.contentDocument?.querySelector?.('svg[viewBox]')));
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
            style={{ height, width: phone && wide ? `max(100%, ${WIDE_SVG_PX}px)` : '100%', border: 0, display: 'block' }}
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
                    position: 'absolute',
                    top: 0,
                    right: 0,
                    bottom: 0,
                    width: 32,
                    pointerEvents: 'none',
                    background: 'linear-gradient(to right, transparent, rgba(15, 23, 42, 0.22))',
                    opacity: more ? 1 : 0,
                    transition: 'opacity 0.15s',
                }}
            />
        </div>
    );
};

export default DiagramFrame;
