import React, { useState, useRef, useEffect, useId } from 'react';
import axios from '../../api/client';
import { Upload, X, CheckCircle, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import './ImageUpload.css';
import SmartImage from './SmartImage';
import { formatStaticUrl } from '../../utils/formatters';
import { getErrorMessage } from '../../utils/apiError';

/**
 * ImageUpload Component
 * 
 * @param {string} uploadUrl - API endpoint to upload to
 * @param {string} fieldName - Form field name for the file
 * @param {string} initialImage - Initial image URL to display
 * @param {function} onUploadSuccess - Callback with server response { new_url, filename }
 * @param {function} onRemove - Callback when image is removed
 * @param {string} label - Display label
 * @param {string} secondaryLabel - Display secondary text
 */
const ImageUpload = ({ 
  uploadUrl, 
  fieldName = 'file', 
  initialImage = null, 
  onUploadSuccess = () => {}, 
  onRemove = () => {},
  label = 'Upload Image',
  secondaryLabel = 'PNG, JPG, WebP or GIF (max. 10MB)',
  uploadText = 'Click to upload or drag and drop'
}) => {
  const [preview, setPreview] = useState(initialImage);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [success, setSuccess] = useState(false);
  const fileInputRef = useRef(null);
  const hintId = useId();
  const abortControllerRef = useRef(null);
  const isMountedRef = useRef(true);
  // The image that is actually stored: a failed upload puts the preview back to it
  const savedImageRef = useRef(initialImage);
  // Bumped per picked file and on failure, so a slow local read never lands over a reverted preview
  const attemptRef = useRef(0);

  // Sync preview when initialImage changes from parent
  useEffect(() => {
    savedImageRef.current = initialImage;
    setPreview(initialImage);
  }, [initialImage]);

  // Track mount state so async callbacks don't update state after unmount.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortControllerRef.current?.abort();
    };
  }, []);

  const processFile = (file) => {
    if (!file.type.startsWith('image/')) {
      toast.error('Please select a valid image file');
      return;
    }
    setSuccess(false);

    if (file.size > 10 * 1024 * 1024) {
      toast.error('File is too large (max 10MB)');
      return;
    }

    const attempt = ++attemptRef.current;
    const reader = new FileReader();
    reader.onloadend = () => {
      if (attemptRef.current === attempt) setPreview(reader.result);
    };
    reader.readAsDataURL(file);

    uploadFile(file);
  };

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    processFile(file);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isUploading) setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (isUploading) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      processFile(file);
    }
  };

  const uploadFile = async (file) => {
    // Cancel any in-flight upload before starting a new one.
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    if (!isMountedRef.current) return;
    setIsUploading(true);
    setProgress(0);

    const formData = new FormData();
    formData.append(fieldName, file);

    try {
      const response = await axios.post(uploadUrl, formData, {
        signal: controller.signal,
        onUploadProgress: (progressEvent) => {
          if (!isMountedRef.current) return;
          const percentCompleted = Math.round((progressEvent.loaded * 100) / progressEvent.total);
          setProgress(percentCompleted);
        },
      });

      if (!isMountedRef.current) return;
      // Backend returns { status: 'success', data: { new_url, filename } }
      if (response.data.status === 'success') {
        const { new_url, filename } = response.data.data;
        savedImageRef.current = new_url;
        setSuccess(true);
        toast.success('Image uploaded successfully');
        onUploadSuccess({ new_url, filename });
      } else {
        attemptRef.current += 1;
        setPreview(savedImageRef.current);
        toast.error(getErrorMessage({ response }, 'Upload failed'));
      }
    } catch (err) {
      if (err.name === 'CanceledError' || err.code === 'ERR_CANCELED') return;
      if (!isMountedRef.current) return;
      console.error('Upload error:', err);
      attemptRef.current += 1;
      setPreview(savedImageRef.current);
      const errorMessage = getErrorMessage(err, 'Server error during upload');
      toast.error(errorMessage);
    } finally {
      if (isMountedRef.current) {
        setIsUploading(false);
      }
    }
  };

  const clearPreview = (e) => {
    if (e) e.stopPropagation();
    abortControllerRef.current?.abort();
    savedImageRef.current = null;
    setPreview(null);
    setSuccess(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
    onRemove();
  };

  return (
    <div className="image-upload-wrapper">
      <div className="image-upload-header">
        <span className="image-upload-label">{label}</span>
      </div>
      
      {/* Clicking anywhere in the drop area is a mouse shortcut; the file input inside is the keyboard control. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events */}
      <div
        className={`image-upload-container ${isUploading ? 'uploading' : ''} ${isDragging ? 'dragging' : ''} ${success ? 'success' : ''}`}
        onClick={(e) => { if (!isUploading && e.target !== fileInputRef.current) fileInputRef.current?.click(); }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <input 
          type="file" 
          ref={fileInputRef} 
          onChange={handleFileChange} 
          accept="image/*"
          className="sr-only"
          aria-label={label}
          aria-describedby={hintId}
        />
        
        {preview ? (
          <div className="image-preview-overlay">
            <SmartImage 
              src={formatStaticUrl(preview)} 
              alt="Upload preview" 
              className="preview-img" 
              fallbackType="project"
            />
            <span id={hintId} className="sr-only">{secondaryLabel}</span>
            <div className="preview-controls">
              {!isUploading && (
                <button 
                  type="button"
                  className="remove-btn" 
                  onClick={clearPreview}
                  title="Remove image"
                  aria-label="Remove image"
                >
                  <X size={16} />
                </button>
              )}
            </div>
            {!isUploading && (
              <div className="preview-hover-hint">
                <Upload size={14} />
                <span>Change Image</span>
              </div>
            )}
          </div>
        ) : (
          <div className="upload-placeholder">
            <div className="upload-icon-circle">
              <Upload size={24} className="upload-icon" />
            </div>
            <p className="upload-text">{uploadText}</p>
            <p className="upload-hint" id={hintId}>{secondaryLabel}</p>
          </div>
        )}

        {isUploading && (
          <div className="upload-progress-overlay">
            <div className="progress-content">
              <Loader2 className="spinner" />
              <span>{progress}%</span>
              <div className="progress-bar-bg">
                <div className="progress-bar-fill" style={{ width: `${progress}%` }}></div>
              </div>
            </div>
          </div>
        )}

        {success && !isUploading && (
          <div className="upload-status-badge success">
            <CheckCircle size={14} />
            <span>Success</span>
          </div>
        )}
      </div>
    </div>
  );
};

export default ImageUpload;
