import React from 'react';
import { Activity, Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

// submitPath: the viewer's own Learning Path, where work is submitted; without it there is no "+".
const CourseProgress = ({ target, isParentView = false, studentId = null, submitPath = null }) => {
    const navigate = useNavigate();
    const inProgressCourses = [];
    const completedCourses = [];
    if (target.course_progress) {
        const addActive = (breakdown, track) => {
            if (!breakdown) return;
            const started = breakdown.filter(c => c.levels_completed > 0).map(c => ({ ...c, track }));
            started.forEach(c => {
                const done = !c.levels_total || c.levels_completed >= c.levels_total;
                (done ? completedCourses : inProgressCourses).push(c);
            });
        };

        addActive(target.course_progress.codecombat?.breakdown, 'codecombat');
        addActive(target.course_progress.ozaria?.breakdown, 'ozaria');
        addActive(target.course_progress['3d-modeling']?.breakdown, '3d');
    }

    // In-progress courses from every track first; completed ones only fill the spare slots
    const activeCourses = [...inProgressCourses, ...completedCourses];

    // De-duplicate if needed and get top 3
    const displayCourses = activeCourses.slice(0, 3);
    const ccLevels = target.cc_levels !== undefined ? target.cc_levels : (target.course_progress?.codecombat?.levels_completed || 0);
    const ozLevels = target.oz_levels !== undefined ? target.oz_levels : (target.course_progress?.ozaria?.levels_completed || 0);
    const tdLevels = target.td_levels !== undefined ? target.td_levels : (target.course_progress?.['3d-modeling']?.levels_completed || 0);
    const totalLevels = ccLevels + ozLevels + tdLevels;

    if (totalLevels === 0) return null;

    const handleNavigate = (e, courseName = null) => {
        if (e) {
            e.stopPropagation();
        }
        if (isParentView && studentId) {
            navigate(`/parent/course-progress/${target.slug || studentId}`, { state: { target, highlightCourseName: courseName } });
        } else {
            navigate(`/course-progress/${target.slug}`, { state: { target, highlightCourseName: courseName } });
        }
    };

    return (
        <section className="dashboard-panel panel-progress">
            <div role="button" tabIndex={0}
                className="panel-header d-flex justify-between align-center cursor-pointer"
                onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.currentTarget.click(); } }} onClick={(e) => handleNavigate(e)}
                title="View Detailed Tree"
            >
                <h2 className="pointer-events-none d-flex align-center gap-sm">
                    <Activity size={20} /> Course Progress
                </h2>
                {!isParentView && submitPath && (
                    <Link to={submitPath} state={{ openSubmit: true }} title="Submit Challenge" className="text-secondary d-flex align-center ml-xs" onClick={e => e.stopPropagation()}>
                        <Plus size={20} />
                    </Link>
                )}
            </div>
            <div className="progress-list-container">
                <div className="progress-list">
                    {displayCourses.length > 0 ? displayCourses.map((c, idx) => {
                        const percent = c.levels_total ? Math.round((c.levels_completed / c.levels_total) * 100) : 100;
                        const isOzaria = c.track === 'ozaria' || c.course_name.toLowerCase().includes('ozaria') || c.course_id?.toLowerCase().includes('ozaria');
                        const fillClass = c.track === '3d' ? 'td' : (isOzaria ? 'ozaria' : '');
                        return (
                            <div role="button" tabIndex={0}
                                key={idx}
                                onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.currentTarget.click(); } }} onClick={(e) => handleNavigate(e, c.course_name)}
                                className="progress-item cursor-pointer transition-bg"
                                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--panel-hover-bg, rgba(255,255,255,0.05))'}
                                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                                title="View in Course Tree"
                            >
                                <div className="prog-label">
                                    <span>{c.course_name}</span>
                                    <span>{percent}%</span>
                                </div>
                                <div className="progress-track">
                                    <div className={`progress-fill ${fillClass}`} style={{ width: `${percent}%` }}></div>
                                </div>
                                <small>{c.levels_completed} / {c.levels_total || c.levels_completed} Levels</small>
                            </div>
                        );
                    }) : (
                        <p className="text-center text-muted">No courses started yet.</p>
                    )}
                </div>
            </div>
            <div role="button" tabIndex={0}
                className="mt-md text-center text-secondary text-sm cursor-pointer"
                onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.currentTarget.click(); } }} onClick={(e) => handleNavigate(e)}
            >
                <strong>{totalLevels}</strong> Total Levels Completed
            </div>
        </section>
    );
};

export default CourseProgress;
