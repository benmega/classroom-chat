import React, { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import useModalA11y from '../../hooks/useModalA11y';

const PfpCropModal = ({ isCropping, cropImgRef, cropImage, isUploadingPic, isCropperReady = true, onCancel, onSave }) => {
    const dialogRef = useRef(null);
    const titleId = useId();

    // A save in flight cannot be cancelled: the photo changes either way.
    const handleCancel = () => { if (!isUploadingPic) onCancel(); };

    useModalA11y({ isOpen: Boolean(isCropping), onClose: handleCancel, containerRef: dialogRef });

    if (!isCropping) return null;

    return createPortal(
        <div className="profile-modal-overlay crop-modal-overlay">
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="modal-content crop-modal-content">
                <div className="modal-header">
                    <h2 id={titleId}>Adjust Profile Picture</h2>
                    <button className="close-modal" onClick={handleCancel} disabled={isUploadingPic} aria-label="Close"><X size={24} /></button>
                </div>
                <div className="crop-area">
                    <img ref={cropImgRef} src={cropImage} alt="To crop" className="max-w-100" />
                </div>
                <div className="profile-modal-footer">
                    <button className="btn-secondary" onClick={handleCancel} disabled={isUploadingPic}>Cancel</button>
                    <button className="btn-primary" onClick={onSave} disabled={isUploadingPic || !isCropperReady}>
                        {isUploadingPic ? 'Saving...' : 'Save Changes'}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

export default PfpCropModal;
