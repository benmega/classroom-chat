import React from 'react';
import { useNavigate } from 'react-router-dom';
import LandingSlideshow from './LandingSlideshow';
import './Landing.css';

const LandingMobile = () => {
    const navigate = useNavigate();

    return (
        <div className="landing-page landing-page-mobile animate-page-entry">
            <nav className="landing-nav glass-panel mobile-nav">
                <div className="landing-nav-brand">
                    <img src="/images/logo.png" alt="Classroom Chat Logo" className="brand-icon w-32px h-32px" />
                    <h1 className="text-1-25rem">Classroom Chat</h1>
                </div>
            </nav>

            <main className="landing-main">
                <section className="hero-section hero-mobile">
                    <div className="hero-content align-center text-center">
                        <h2 className="animate-fade-in landing-mobile-title">
                            Ready to <span className="text-primary-color">level up</span> your coding?
                        </h2>
                        <p className="hero-subtitle animate-fade-in" style={{ animationDelay: '0.1s' }}>
                            A space for students to build projects and parents to track progress.
                        </p>
                        
                        <div className="hero-visual animate-float">
                            <LandingSlideshow style={{ width: '100%', maxWidth: '100%', borderRadius: '16px' }} />
                        </div>

                        <div className="hero-cta landing-mobile-actions animate-fade-in" style={{ animationDelay: '0.2s' }}>
                            <button onClick={() => navigate('/signup')} className="btn-premium btn-premium-lg">
                                I'm New
                            </button>
                            <button onClick={() => navigate('/login')} className="btn-secondary btn-secondary-lg">
                                I'm Back
                            </button>
                        </div>
                    </div>
                </section>


            </main>

        </div>
    );
};

export default LandingMobile;
