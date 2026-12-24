import React, { useEffect, useRef, useState } from 'react';
import useMediaQuery from '../../hooks/useMediaQuery';

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

// Padding cells (before the first / after the last day of the grid) are null: no tooltip for them.
const cellTitle = (cell) => {
    if (!cell) return undefined;
    return `${plural(cell.count || 0, 'challenge')} on ${cell.date}`;
};

const summarise = (days) => {
    const total = days.reduce((sum, day) => sum + (day.count || 0), 0);
    const active = days.filter((day) => day.count > 0).length;
    return `${plural(total, 'challenge')} on ${plural(active, 'day')}`;
};

// Rows are weekdays and columns are weeks: [row step, column step] per arrow key.
const ARROWS = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };

const ContributionGraph = ({ data }) => {
    const containerRef = useRef(null);
    const isPhone = useMediaQuery('(max-width: 800px)');
    const [pickedDate, setPickedDate] = useState(null);

    // On phones the graph scrolls sideways: hide a month name that is only partly in view.
    useEffect(() => {
        const box = containerRef.current;
        if (!isPhone || !box) return undefined;
        const update = () => {
            const edge = box.getBoundingClientRect();
            box.querySelectorAll('.month-label').forEach((label) => {
                const r = label.getBoundingClientRect();
                label.style.visibility = r.left < edge.left - 0.5 || r.right > edge.right + 0.5 ? 'hidden' : '';
            });
        };
        update();
        box.addEventListener('scroll', update, { passive: true });
        return () => {
            box.removeEventListener('scroll', update);
            box.querySelectorAll('.month-label').forEach((label) => { label.style.visibility = ''; });
        };
    }, [isPhone, data]);

    if (!data || !data.rows) return <div className="no-data">No activity data available.</div>;

    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const days = data.rows.flat().filter(Boolean);
    const dates = days.map((day) => day.date).sort();
    const picked = days.find((day) => day.date === pickedDate);
    // One cell is in the tab order (the last picked, else the latest day); arrow keys reach the rest.
    const tabDate = picked?.date ?? dates[dates.length - 1];
    const summary = summarise(days);

    const moveFocus = (event, rIdx, cIdx) => {
        let target;
        if (ARROWS[event.key]) {
            const [rowStep, colStep] = ARROWS[event.key];
            target = data.rows[rIdx + rowStep]?.[cIdx + colStep];
        } else if (event.key === 'Home' || event.key === 'End') {
            const filled = data.rows[rIdx].filter(Boolean);
            target = filled[event.key === 'Home' ? 0 : filled.length - 1];
        } else {
            return;
        }
        event.preventDefault();
        if (target) containerRef.current.querySelector(`[data-date="${target.date}"]`)?.focus();
    };

    return (
        <div className="contribution-graph">
            <div className="contribution-container" ref={containerRef}>
                <div className="graph-header" aria-hidden="true">
                    {data.months?.map((m, i) => (
                        <span key={i} className="month-label" style={{ gridColumn: `span ${m.colspan}` }}>
                            {i === 0 && m.colspan <= 2 ? '' : m.name}
                        </span>
                    ))}
                </div>
                <div className="graph-grid">
                    <div className="weekday-labels" aria-hidden="true">
                        {weekdays.map((d, i) => (
                            <span key={i} className="weekday-label">{i % 2 === 1 ? d : ''}</span>
                        ))}
                    </div>
                    <div
                        className="rows-container"
                        role="grid"
                        aria-label={`Activity, ${dates[0]} to ${dates[dates.length - 1]}: ${summary}`}
                    >
                        {data.rows.map((row, rIdx) => (
                            <div key={rIdx} className="graph-row" role="row">
                                {row.map((cell, cIdx) => (cell ? (
                                    <div
                                        key={cell.date}
                                        className={`graph-cell level-${cell.level || 0}`}
                                        role="gridcell"
                                        title={cellTitle(cell)}
                                        aria-label={cellTitle(cell)}
                                        data-date={cell.date}
                                        tabIndex={cell.date === tabDate ? 0 : -1}
                                        onFocus={() => setPickedDate(cell.date)}
                                        onClick={() => setPickedDate(cell.date)}
                                        onKeyDown={(e) => moveFocus(e, rIdx, cIdx)}
                                    ></div>
                                ) : (
                                    <div key={cIdx} className="graph-cell level-0" role="gridcell"></div>
                                )))}
                            </div>
                        ))}
                    </div>
                </div>
                {/* The colour scale means nothing without sight: every cell is named with its count. */}
                <div className="graph-footer" aria-hidden="true">
                    <span>Less</span>
                    <div className="footer-cells">
                        <div className="graph-cell level-0"></div>
                        <div className="graph-cell level-1"></div>
                        <div className="graph-cell level-2"></div>
                        <div className="graph-cell level-3"></div>
                        <div className="graph-cell level-4"></div>
                    </div>
                    <span>More</span>
                </div>
            </div>
            {/* The total, or the tapped / focused day: hover titles do not exist on touch screens. */}
            <p className="graph-summary">{picked ? cellTitle(picked) : summary}</p>
        </div>
    );
};

export default ContributionGraph;
