import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useMediaQuery from '../../hooks/useMediaQuery';
import diagramStyles from './quizDiagramStyles';

const MIN_HEIGHT = 40;
const WIDE_SVG_PX = 520;

const buildDocument = (html) =>
    `<!doctype html><html><head><meta charset="utf-8"><style>${diagramStyles}</style>` +
    '<style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}</style>' +
    `</head><body>${html}</body></html>`;

/**
 * Renders quiz diagram markup in a sandboxed iframe. No scripts run (sandbox lacks allow-scripts);
 * allow-same-origin is only there so the parent can measure the content and size the frame to it.
 */
const DiagramFrame = ({ html, title = 'Diagram' }) => {
    const frameRef = useRef(null);
    const observerRef = useRef(null);
    const [height, setHeight] = useState(MIN_HEIGHT);
    const [wide, setWide] = useState(false);
    const phone = useMediaQuery('(max-width: 800px)');
    const srcDoc = useMemo(() => (html ? buildDocument(html) : ''), [html]);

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

    return phone ? <div style={{ overflowX: 'auto' }}>{frame}</div> : frame;
};

export default DiagramFrame;
