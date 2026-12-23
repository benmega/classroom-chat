import React, { useState, useCallback, useEffect, useRef } from 'react';
import { StickyNote, Camera, Upload, Trash2, Loader2 } from 'lucide-react';
import SmartImage from '../common/SmartImage';
import CameraModal from './CameraModal';

const DigitalNotebook = ({ notes, isOwner, canUpload, isUploading = false, onFileUpload, onDeleteNote, setSlideshowIndex, fileInputRef, cameraInputRef }) => {
    const [isCameraOpen, setIsCameraOpen] = useState(false);
    const closeCamera = useCallback(() => setIsCameraOpen(false), []);
    // The note being deleted and where it sat: once it is gone, focus moves to whatever took its place
    const deletingRef = useRef(null);
    const sectionRef = useRef(null);
    useEffect(() => {
        const deleting = deletingRef.current;
        if (!deleting || notes?.some((note) => note.id === deleting.id)) return;
        deletingRef.current = null;
        // Leave focus alone if the user has moved on while the request ran
        if (document.activeElement && document.activeElement !== document.body) return;
        const buttons = sectionRef.current?.querySelectorAll('.delete-note');
        const next = buttons?.[Math.min(deleting.index, buttons.length - 1)];
        (next || sectionRef.current)?.focus();
    }, [notes]);
    const deleteNote = (id, index) => {
        deletingRef.current = { id, index };
        onDeleteNote(id);
    };
    
    // Desktop browsers don't natively support <input capture="environment"> so we must use a WebRTC modal fallback.
    const isMobile = /Mobi|Android/i.test(navigator.userAgent);

    if ((!notes || notes.length === 0) && !canUpload) return null;

    const handleModalCapture = (file) => {
        onFileUpload({ target: { files: [file] } }, 'camera');
    };

    return (
        <section className="dashboard-panel panel-notebook" ref={sectionRef} tabIndex={-1} aria-label="Digital Notebook">
            <div className="panel-header between">
                <h2><StickyNote size={20} /> Digital Notebook</h2>
                {canUpload && (
                    <div className="note-actions">
                        {isMobile ? (
                            <label className="btn-icon" htmlFor="camera-upload-input" title="Scan Note" aria-label="Scan note" aria-disabled={isUploading} style={{ cursor: isUploading ? 'default' : 'pointer', opacity: isUploading ? 0.5 : 1 }}>
                                <Camera size={18} />
                            </label>
                        ) : (
                            <button className="btn-icon" onClick={() => setIsCameraOpen(true)} disabled={isUploading} title="Scan Note" aria-label="Scan note">
                                <Camera size={18} />
                            </button>
                        )}
                        
                        {/* 
                            IMPORTANT PREVENT-REGRESSION NOTE: 
                            Mobile browsers (specifically iOS Safari) often ignore the `capture` attribute if the input 
                            has `display: none`. Instead, the input MUST be made visually hidden with absolute positioning.
                            Programmatic clicks (via button onClick) will also strip the capture intent on iOS. Always use 
                            <label htmlFor="..."> to trigger the hidden file input on mobile.
                        */}
                        <input id="camera-upload-input" type="file" ref={cameraInputRef} disabled={isUploading} tabIndex={isMobile ? undefined : -1} onChange={(e) => onFileUpload(e, 'camera')} style={{ position: 'absolute', width: '1px', height: '1px', padding: 0, margin: '-1px', overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 }} accept="image/*" capture aria-label="Scan note" />
                        
                        <label className="btn-icon" htmlFor="file-upload-input" title="Upload Note" aria-label="Upload note" aria-busy={isUploading} aria-disabled={isUploading} style={{ cursor: isUploading ? 'default' : 'pointer', opacity: isUploading ? 0.5 : 1 }}>
                            {isUploading ? <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} /> : <Upload size={18} />}
                        </label>
                        <input id="file-upload-input" type="file" ref={fileInputRef} disabled={isUploading} onChange={(e) => onFileUpload(e, 'upload')} style={{ position: 'absolute', width: '1px', height: '1px', padding: 0, margin: '-1px', overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 }} accept="image/*" aria-label="Upload note" />
                    </div>
                )}
            </div>
            <div className="note-grid-container">
                <div className="note-grid">
                    {notes?.map((note, idx) => (
                        <div key={note.id} className="note-item">
                            <button type="button" className="note-thumb-btn" aria-label={`View note ${idx + 1}`} onClick={() => setSlideshowIndex(idx)}>
                                <SmartImage
                                    src={note.url}
                                    alt=""
                                    fallbackType="project"
                                />
                            </button>
                            {isOwner && (
                                <button className="delete-note" onClick={() => deleteNote(note.id, idx)} aria-label={`Delete note ${idx + 1}`}>
                                    <Trash2 size={14} />
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            </div>
            {isCameraOpen && (
                <CameraModal 
                    isOpen={isCameraOpen} 
                    onClose={closeCamera} 
                    onCapture={handleModalCapture} 
                />
            )}
        </section>
    );
};

export default DigitalNotebook;
