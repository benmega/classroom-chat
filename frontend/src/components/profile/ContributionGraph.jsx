import React, { useEffect, useRef } from 'react';
import useMediaQuery from '../../hooks/useMediaQuery';

// Padding cells (before the first / after the last day of the grid) are null: no tooltip for them.
const cellTitle = (cell) => {
    if (!cell) return undefined;
    const count = cell.count || 0;
    return `${count} ${count === 1 ? 'challenge' : 'challenges'} on ${cell.date}`;
};

const ContributionGraph = ({ data }) => {
    const containerRef = useRef(null);
    const isPhone = useMediaQuery('(max-width: 800px)');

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
    
    return (
        <div className="contribution-container" ref={containerRef}>
            <div className="graph-header">
                {data.months?.map((m, i) => (
                    <span key={i} className="month-label" style={{ gridColumn: `span ${m.colspan}` }}>
                        {i === 0 && m.colspan <= 2 ? '' : m.name}
                    </span>
                ))}
            </div>
            <div className="graph-grid">
                <div className="weekday-labels">
                    {weekdays.map((d, i) => (
                        <span key={i} className="weekday-label">{i % 2 === 1 ? d : ''}</span>
                    ))}
                </div>
                <div className="rows-container">
                    {data.rows.map((row, rIdx) => (
                        <div key={rIdx} className="graph-row">
                            {row.map((cell, cIdx) => (
                                <div 
                                    key={cell?.date ?? cIdx}
                                    className={`graph-cell level-${cell?.level || 0}`}
                                    title={cellTitle(cell)}
                                ></div>
                            ))}
                        </div>
                    ))}
                </div>
            </div>
            <div className="graph-footer">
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
    );
};

export default ContributionGraph;
