import React, { useState, useEffect, useRef } from 'react';
import { User, Pencil } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import './Profile.css';
import '../../assets/css/sprite.css'; 
import ContributionGraph from '../../components/profile/ContributionGraph';

import ProfileHeader from '../../components/profile/ProfileHeader';
import CourseProgress from '../../components/profile/CourseProgress';
import CertificationsList from '../../components/profile/CertificationsList';
import AchievementsList from '../../components/profile/AchievementsList';
import TechnicalSkills from '../../components/profile/TechnicalSkills';
import ProjectPortfolio from '../../components/profile/ProjectPortfolio';
import DigitalNotebook from '../../components/profile/DigitalNotebook';
import ProjectModal from '../../components/profile/ProjectModal';
import NoteSlideshow from '../../components/profile/NoteSlideshow';
import PfpCropModal from '../../components/profile/PfpCropModal';
import JoinClassroom from '../General/JoinClassroom';
import Modal from '../../components/common/Modal';
import ProfileSkeleton from '../../components/profile/ProfileSkeleton';

import { useProfile } from '../../hooks/useProfile';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useMediaQuery from '../../hooks/useMediaQuery';

const Profile = () => {
    useDocumentTitle('Profile');
    const navigate = useNavigate();
    const isPhone = useMediaQuery('(max-width: 800px)');
    const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);
    const joinCloseTimer = useRef(null);
    useEffect(() => () => clearTimeout(joinCloseTimer.current), []);
    const closeJoinModal = () => {
        clearTimeout(joinCloseTimer.current);
        setIsJoinModalOpen(false);
    };
    const {
        profileData,
        isLoading,
        loadError,
        retryProfile,
        refreshProfile,
        selectedProject,
        setSelectedProject,
        slideshowIndex,
        setSlideshowIndex,
        isCropping,
        setIsCropping,
        cropImage,
        isUploadingPic,
        isCropperReady,
        fileInputRef,
        cameraInputRef,
        pfpInputRef,
        cropImgRef,
        isOwner,
        handleDeleteNote,
        handleFileUpload,
        isUploadingNote,
        handlePfpChange,
        handleSaveCrop
    } = useProfile();


    if (isLoading) return <ProfileSkeleton />;
    if (!profileData) {
        if (loadError) {
            return (
                <div className="profile-error">
                    <p>We couldn't load this profile.</p>
                    <button type="button" className="btn-secondary" onClick={retryProfile}>Try again</button>
                </div>
            );
        }
        return <div className="profile-error">Profile not found.</div>;
    }

    const { target, viewer } = profileData;
    const isTargetUser = viewer?.id === target?.id;
    const editLink = isTargetUser ? '/settings' : `/admin/advanced-crud/User/${target?.id}`;
    const submitPath = isTargetUser && target?.slug ? `/course-progress/${target.slug}` : null;

    return (
        <>
        <div className="profile-page">
            <ProfileHeader 
                target={target} 
                isOwner={isOwner} 
                isTargetUser={isTargetUser}
                editLink={editLink}
                pfpInputRef={pfpInputRef}
                onPfpChange={handlePfpChange}
                onJoinClassroomClick={() => setIsJoinModalOpen(true)}
            />

            <div className="dashboard-grid">
                <div className="column-left">
                    {(target.bio || isOwner) ? (
                        <section className="dashboard-panel bio-section">
                            <div className="panel-header between">
                                <h2><User size={20} /> About Me</h2>
                                {isOwner && (
                                    <button 
                                        onClick={() => navigate(editLink)}
                                        className="btn-icon"
                                        title="Edit Profile"
                                    >
                                        <Pencil size={16} />
                                    </button>
                                )}
                            </div>
                            <div className="bio-panel-content">
                                {target.bio ? (
                                    <p className="bio-text">{target.bio}</p>
                                ) : (
                                    <p className="bio-placeholder">
                                        {isOwner 
                                            ? "You haven't added a biography yet. Click 'Edit Profile' to tell your classmates about yourself!" 
                                            : "This student hasn't shared a biography yet."}
                                    </p>
                                )}
                            </div>
                        </section>
                    ) : null}



                    <CourseProgress target={target} submitPath={submitPath} />
                    
                    <CertificationsList certificates={target.certificates} isOwner={isOwner} submitPath={submitPath} />

                    <AchievementsList achievements={target.achievements} isOwner={isOwner} />

                    <TechnicalSkills skills={target.skills} />
                </div>

                <div className="column-right">
                    <ProjectPortfolio 
                        projects={target.projects} 
                        isOwner={isOwner} 
                        setSelectedProject={setSelectedProject}
                        studentId={target.id}
                    />

                    {target.contribution_data?.rows?.some(row => row && row.some(cell => cell && cell.level > 0)) && (
                        <section className="dashboard-panel panel-activity">
                            <div className="panel-header">
                                <h2><User size={20} /> Coding Activity</h2>
                            </div>
                            <div className="activity-visual">
                                <ContributionGraph data={target.contribution_data} />
                            </div>
                        </section>
                    )}

                    <DigitalNotebook 
                        notes={target.notes}
                        isOwner={isOwner}
                        canUpload={isTargetUser}
                        isUploading={isUploadingNote}
                        onFileUpload={handleFileUpload}
                        onDeleteNote={handleDeleteNote}
                        setSlideshowIndex={setSlideshowIndex}
                        fileInputRef={fileInputRef}
                        cameraInputRef={cameraInputRef}
                    />
                </div>
            </div>
        </div>

            <ProjectModal 
                project={selectedProject} 
                onClose={() => setSelectedProject(null)} 
            />

            <NoteSlideshow 
                notes={target.notes}
                currentIndex={slideshowIndex}
                onClose={() => setSlideshowIndex(null)}
                onPrev={() => setSlideshowIndex(i => i > 0 ? i - 1 : target.notes.length - 1)}
                onNext={() => setSlideshowIndex(i => i < target.notes.length - 1 ? i + 1 : 0)}
            />

            <PfpCropModal 
                isCropping={isCropping}
                cropImgRef={cropImgRef}
                cropImage={cropImage}
                isUploadingPic={isUploadingPic}
                isCropperReady={isCropperReady}
                onCancel={() => setIsCropping(false)}
                onSave={handleSaveCrop}
            />

            <Modal
                isOpen={isJoinModalOpen}
                onClose={closeJoinModal}
                title=""
                ariaLabel="Join a classroom"
                maxWidth="500px"
            >
                <div style={isPhone ? undefined : { padding: 'var(--spacing-md)' }}>
                    <JoinClassroom 
                        compact={false} 
                        onJoined={() => {
                            refreshProfile();
                            // Long enough to read the confirmation
                            joinCloseTimer.current = setTimeout(closeJoinModal, 1500);
                        }} 
                    />
                </div>
            </Modal>
        </>
    );
};

export default Profile;
