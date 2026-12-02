import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Award, Plus } from 'lucide-react';
import { safeDate } from '../../utils/formatters';

const AchievementsList = ({ achievements }) => {
    const navigate = useNavigate();

    if (!achievements || achievements.length === 0) return null;

    return (
        <section className="dashboard-panel panel-achievements">
            <div className="panel-header d-flex justify-between align-center">
                <h2><Award size={20} /> Recent Achievements</h2>
                <Link to="/achievements" title="View All Achievements" className="text-secondary d-flex align-center">
                    <Plus size={20} />
                </Link>
            </div>
            <div className="achievement-strip-container">
                <div className="achievement-strip">
                    {achievements.map(ua => {
                        const earnedDate = safeDate(ua.earned_at);
                        return (
                            <div role="button" tabIndex={0} key={ua.id} className="ach-strip-item clickable cursor-pointer" title={ua.achievement?.description} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => navigate('/achievements')}>
                                <div className={`badge badge-${ua.achievement?.slug || 'default'} mini`}>&nbsp;</div>
                                <div className="ach-strip-info">
                                    <span className="ach-name">{ua.achievement?.name}</span>
                                    {earnedDate && <span className="ach-date">{earnedDate}</span>}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </section>
    );
};

export default AchievementsList;
