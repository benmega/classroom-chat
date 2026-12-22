import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Mic, MicOff, Settings, Monitor, Play, Pause, Square, Video } from 'lucide-react';
import SetupTestRecorder from './SetupTestRecorder';
import { showConfirm } from '../../utils/confirm';
import './ScreenRecorder.css';

class ScreenRecorderCore {
  constructor(settings, onStatusChange, onTimerUpdate) {
    this.mediaRecorder = null;
    this.recordedChunks = [];
    this.animationFrameId = null;
    this.screenStream = null;
    this.camStream = null;
    this.canvas = null;
    this.ctx = null;
    this.canvasStream = null;
    this.combinedStream = null;
    this.isRecording = false;
    this.isPaused = false;
    this.startTime = null;
    this.pausedTime = 0;
    this.timerInterval = null;
    this.settings = settings;
    this.onStatusChange = onStatusChange;
    this.onTimerUpdate = onTimerUpdate;
    this.screenVideo = null;
    this.camVideo = null;
    this.stopping = false;
    this.discarded = false;
    this.resolveResult = null;
    this.error = null;
  }

  getQualityConstraints() {
    const constraints = { '480p': { width:854,height:480 }, '720p': { width:1280,height:720 }, '1080p':{ width:1920,height:1080 }, '1440p':{ width:2560,height:1440 } };
    return constraints[this.settings.quality] || constraints['720p'];
  }

  getOverlaySize(canvasHeight) {
    const pct = this.settings.overlaySize || 40;
    return Math.floor(canvasHeight * (pct / 100));
  }

  getOverlayPosition(canvasWidth, canvasHeight, size) {
    const margin = 20;
    const positions = {
      'bottom-left': {x:margin, y:canvasHeight-size-margin},
      'bottom-right': {x:canvasWidth-size-margin, y:canvasHeight-size-margin},
      'top-left': {x:margin, y:margin},
      'top-right': {x:canvasWidth-size-margin, y:margin}
    };
    return positions[this.settings.overlayPosition] || positions['bottom-left'];
  }

  drawOverlay(camVideo, x, y, size) {
    if (!this.ctx) return;
    this.ctx.save();
    switch(this.settings.overlayShape){
      case 'circle': this.ctx.beginPath(); this.ctx.arc(x+size/2, y+size/2, size/2,0,Math.PI*2); this.ctx.closePath(); this.ctx.clip(); break;
      case 'rectangle': this.ctx.beginPath(); this.ctx.rect(x,y,size,size); this.ctx.clip(); break;
      case 'rounded': this.ctx.beginPath(); this.ctx.roundRect(x,y,size,size,15); this.ctx.clip(); break;
    }
    this.ctx.drawImage(camVideo,x,y,size,size);
    this.ctx.restore();

    this.ctx.save();
    this.ctx.strokeStyle='rgba(255,255,255,0.8)'; this.ctx.lineWidth=3;
    switch(this.settings.overlayShape){
      case 'circle': this.ctx.beginPath(); this.ctx.arc(x+size/2,y+size/2,size/2,0,Math.PI*2); this.ctx.stroke(); break;
      case 'rectangle': this.ctx.strokeRect(x,y,size,size); break;
      case 'rounded': this.ctx.beginPath(); this.ctx.roundRect(x,y,size,size,15); this.ctx.stroke(); break;
    }
    this.ctx.restore();
  }

  startTimer() {
    this.startTime = Date.now()-this.pausedTime;
    this.timerInterval = setInterval(() => {
      if(!this.isPaused){
        const elapsed = Math.floor((Date.now()-this.startTime)/1000);
        const min = Math.floor(elapsed/60).toString().padStart(2,'0');
        const sec = (elapsed%60).toString().padStart(2,'0');
        if (this.onTimerUpdate) this.onTimerUpdate(`${min}:${sec}`);
      }
    },1000);
  }

  stopTimer() { 
    if(this.timerInterval){ clearInterval(this.timerInterval); this.timerInterval=null; } 
    this.startTime=null; 
    this.pausedTime=0; 
    if (this.onTimerUpdate) this.onTimerUpdate('00:00'); 
  }

  async begin(previewElement) {
    try {
      if (this.onStatusChange) this.onStatusChange('Initializing...');
      const qualityConstraints = this.getQualityConstraints();
      this.screenStream = await navigator.mediaDevices.getDisplayMedia({ video: { ...qualityConstraints, frameRate: 30 }, audio: false });
      if (this.discarded) { this.cleanup(); return null; }
      
      try {
        this.camStream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: this.settings.includeMicrophone });
      } catch (e) {
        console.warn("Could not get camera/mic stream", e);
        // Fallback or handle failure
      }
      if (this.discarded) { this.cleanup(); return null; }

      this.screenVideo = document.createElement('video');
      this.screenVideo.srcObject = this.screenStream;
      this.screenVideo.muted = true;
      this.screenVideo.playsInline = true;
      await this.screenVideo.play();
      
      if (this.camStream) {
        this.camVideo = document.createElement('video');
        this.camVideo.srcObject = this.camStream;
        this.camVideo.muted = true;
        this.camVideo.volume = 0;
        this.camVideo.playsInline = true;
        await this.camVideo.play();
      }
      if (this.discarded) { this.cleanup(); return null; }

      this.canvas = document.createElement('canvas');
      const settings = this.screenStream.getVideoTracks()[0].getSettings();
      this.canvas.width = settings.width || qualityConstraints.width;
      this.canvas.height = settings.height || qualityConstraints.height;
      this.ctx = this.canvas.getContext('2d');

      if (previewElement) {
        const previewStream = new MediaStream(this.canvas.captureStream(30).getVideoTracks());
        previewElement.srcObject = previewStream;
        previewElement.muted = true;
        previewElement.volume = 0;
      }

      this.isRecording = true;

      const draw = () => {
        if (!this.isRecording) return;
        this.ctx.drawImage(this.screenVideo, 0, 0, this.canvas.width, this.canvas.height);
        
        if (this.camVideo) {
          const size = this.getOverlaySize(this.canvas.height);
          const pos = this.getOverlayPosition(this.canvas.width, this.canvas.height, size);
          this.drawOverlay(this.camVideo, pos.x, pos.y, size);
        }
        
        this.animationFrameId = setTimeout(draw, 1000 / 30);
      };
      
      if (this.screenVideo.readyState >= 2) {
        draw();
      } else {
        this.screenVideo.onplay = draw;
      }

      this.canvasStream = this.canvas.captureStream(30);
      const tracks = [...this.canvasStream.getVideoTracks()];
      if (this.settings.includeMicrophone && this.camStream && this.camStream.getAudioTracks().length > 0) {
        tracks.push(...this.camStream.getAudioTracks());
      }
      this.combinedStream = new MediaStream(tracks);

      let options = MediaRecorder.isTypeSupported('video/webm; codecs=vp9,opus') ?
        { mimeType: 'video/webm; codecs=vp9,opus', videoBitsPerSecond: 1000000 } :
        MediaRecorder.isTypeSupported('video/webm; codecs=vp8,opus') ?
        { mimeType: 'video/webm; codecs=vp8,opus', videoBitsPerSecond: 1000000 } :
        MediaRecorder.isTypeSupported('video/webm') ?
        { mimeType: 'video/webm', videoBitsPerSecond: 1000000 } :
        { videoBitsPerSecond: 1000000 };

      this.mediaRecorder = new MediaRecorder(this.combinedStream, options);
      this.recordedChunks = [];
      this.mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) this.recordedChunks.push(e.data); };
      
      // Return a promise that resolves with the blob when recording stops
      return new Promise((resolve) => {
        this.resolveResult = resolve;
        this.mediaRecorder.onstop = () => {
          this.resolveResult = null;
          this.cleanup();
          if (this.recordedChunks.length === 0) {
            if (this.onStatusChange) this.onStatusChange('Recording Error: No data');
            resolve(null);
            return;
          }
          const blob = new Blob(this.recordedChunks, { type: 'video/webm' });
          resolve(blob);
        };
        this.mediaRecorder.start(1000);
        this.startTimer();
        if (this.onStatusChange) this.onStatusChange('Recording');
      });

    } catch (e) {
      console.error(e); 
      this.error = e;
      this.cleanup();
      return null;
    }
  }

  stopRecording() { 
    if(this.mediaRecorder && this.isRecording){ 
      this.stopping = true;
      this.mediaRecorder.stop(); 
      this.isRecording=false; 
      this.stopTimer(); 
      if (this.onStatusChange) this.onStatusChange('Processing...'); 
    } 
  }

  togglePause() {
    if(!this.mediaRecorder || !this.isRecording) return;
    if(this.isPaused){ 
      this.mediaRecorder.resume(); 
      this.isPaused=false; 
      this.startTime=Date.now()-this.pausedTime; 
      if (this.onStatusChange) this.onStatusChange('Recording'); 
    } else { 
      this.mediaRecorder.pause(); 
      this.isPaused=true; 
      this.pausedTime=Date.now()-this.startTime; 
      if (this.onStatusChange) this.onStatusChange('Paused'); 
    }
  }

  // Ends the take without delivering it: stops the recorder and every track, and settles begin() with null
  abort() {
    // A take already being finished is delivered, not discarded
    if (this.stopping) return;
    this.discarded = true;
    const resolve = this.resolveResult;
    this.resolveResult = null;
    this.cleanup();
    if (resolve) resolve(null);
  }

  cleanup() {
    if (this.mediaRecorder) {
      this.mediaRecorder.onstop = null;
      this.mediaRecorder.ondataavailable = null;
      if (this.mediaRecorder.state && this.mediaRecorder.state !== 'inactive') {
        try { this.mediaRecorder.stop(); } catch (e) { console.warn('Could not stop the recorder', e); }
      }
    }
    this.stopTimer();
    if (this.canvasStream) this.canvasStream.getTracks().forEach(t => t.stop());
    if (this.animationFrameId) { clearTimeout(this.animationFrameId); this.animationFrameId = null; }
    if (this.screenStream) this.screenStream.getTracks().forEach(t => t.stop()); this.screenStream = null;
    if (this.camStream) this.camStream.getTracks().forEach(t => t.stop()); this.camStream = null;
    if (this.screenVideo) { this.screenVideo.pause(); this.screenVideo.srcObject = null; }
    if (this.camVideo) { this.camVideo.pause(); this.camVideo.srcObject = null; }
    this.isRecording = false; this.isPaused = false; this.mediaRecorder = null; this.canvas = null; this.ctx = null; this.canvasStream = null; this.combinedStream = null;
  }
}

const describeStartError = (error) => {
  if (!error) return 'Nothing was recorded. Try again.';
  switch (error.name) {
    case 'NotAllowedError':
    case 'AbortError':
    case 'SecurityError':
      return 'Screen sharing was cancelled or not allowed. Choose a screen or window to record.';
    case 'NotFoundError':
      return 'No screen to share was found.';
    default:
      return 'Could not start the recording. Try again.';
  }
};

const ScreenRecorder = ({ isOpen, onClose, onRecordingComplete }) => {
  const [stage, setStage] = useState('setup'); // 'setup' | 'test' | 'recording'
  const [settings, setSettings] = useState({
    overlayPosition: 'bottom-left',
    overlaySize: 40,
    overlayShape: 'circle',
    quality: '720p',
    includeMicrophone: true
  });
  const [status, setStatus] = useState('');
  const [timer, setTimer] = useState('00:00');
  const [isPaused, setIsPaused] = useState(false);
  const [startError, setStartError] = useState('');
  
  const recorderRef = useRef(null);
  const previewVideoRef = useRef(null);
  const modalRef = useRef(null);

  useEffect(() => {
    if (!isOpen) {
      if (recorderRef.current) {
        recorderRef.current.abort();
        recorderRef.current = null;
      }
      setTimeout(() => setStage('setup'), 0);
      return;
    }

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        // A take in progress (or starting) is only ended by the X, after a confirmation
        if (!recorderRef.current) onClose();
      } else if (e.key === 'Tab') {
        if (!modalRef.current) return;
        const focusableElements = modalRef.current.querySelectorAll(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (focusableElements.length === 0) return;

        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === firstElement) {
            lastElement.focus();
            e.preventDefault();
          }
        } else {
          if (document.activeElement === lastElement) {
            firstElement.focus();
            e.preventDefault();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    if (modalRef.current) {
      const focusableElements = modalRef.current.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (focusableElements.length > 0) {
        focusableElements[0].focus();
      } else {
        modalRef.current.focus();
      }
    }
    
    // The inline value, not the computed one: inside the signed-in shell a stylesheet rule already
    // computes to hidden, and writing that back would leave the page locked after the shell is gone.
    const originalStyle = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = originalStyle;
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleStartRecording = async () => {
    setStartError('');
    setIsPaused(false);
    setStage('recording');
    const recorder = new ScreenRecorderCore(settings, setStatus, setTimer);
    recorderRef.current = recorder;
    
    // We need to wait for the next render for previewVideoRef to be available
    setTimeout(async () => {
      const blob = await recorder.begin(previewVideoRef.current);
      if (blob) {
        onRecordingComplete(blob);
      } else if (!recorder.discarded && recorderRef.current === recorder) {
        recorderRef.current = null;
        setStartError(describeStartError(recorder.error));
        setStage('setup');
      }
    }, 100);
  };

  const handleClose = async () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.isRecording) {
      const discard = await showConfirm('The recording so far will be lost.', {
        title: 'Discard recording?',
        confirmText: 'Discard',
        destructive: true,
      });
      if (!discard) return;
    }
    if (recorder) recorder.abort();
    onClose();
  };

  const handleStopRecording = () => {
    if (recorderRef.current) {
      recorderRef.current.stopRecording();
    }
  };

  const handleTogglePause = () => {
    if (recorderRef.current) {
      recorderRef.current.togglePause();
      setIsPaused(recorderRef.current.isPaused);
    }
  };

  const shapes = ['circle', 'rectangle', 'rounded'];
  const handleShapeClick = () => {
    const nextIndex = (shapes.indexOf(settings.overlayShape) + 1) % shapes.length;
    setSettings({ ...settings, overlayShape: shapes[nextIndex] });
  };

  const qMap = ['480p', '720p', '1080p', '1440p'];
  const qIndex = qMap.indexOf(settings.quality);

  const getCameraStyle = () => {
    const style = {
      height: `${settings.overlaySize}%`,
      top: 'auto', bottom: 'auto', left: 'auto', right: 'auto'
    };
    
    if (settings.overlayShape === 'circle') style.borderRadius = '50%';
    else if (settings.overlayShape === 'rounded') style.borderRadius = '25%';
    else style.borderRadius = '0';
    
    const margin = '5%';
    if (settings.overlayPosition.includes('top')) style.top = margin;
    else style.bottom = margin;
    
    if (settings.overlayPosition.includes('left')) style.left = margin;
    else style.right = margin;
    
    return style;
  };

  const handleKeyDownAction = (e, callback) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      callback();
    }
  };

  const modalContent = (
    <div className="screen-recorder-modal-overlay" onClick={() => { if (stage !== 'recording') onClose(); }} role="presentation">
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events */}
      <div 
        className="screen-recorder-modal" 
        onClick={e => e.stopPropagation()}
        ref={modalRef}
        tabIndex="-1"
        role="dialog"
        aria-modal="true"
        aria-labelledby="screen-recorder-title"
      >
        <header>
          <h1 id="screen-recorder-title">
            {stage === 'setup' ? 'Screen + Camera Setup' : stage === 'test' ? 'Test Camera + Mic' : status || 'Recording...'}
          </h1>
          <button className="screen-recorder-close-btn" onClick={handleClose} aria-label="Close recorder"><X size={32} /></button>
        </header>

        {stage === 'setup' ? (
          <div className="screen-recorder-page">
            <div className="hud-container">
              <div className="layout-preview">
                <div className="corner-target top-left" tabIndex="0" role="button" onClick={() => setSettings({...settings, overlayPosition: 'top-left'})} onKeyDown={(e) => handleKeyDownAction(e, () => setSettings({...settings, overlayPosition: 'top-left'}))} aria-label="Position overlay top-left"></div>
                <div className="corner-target top-right" tabIndex="0" role="button" onClick={() => setSettings({...settings, overlayPosition: 'top-right'})} onKeyDown={(e) => handleKeyDownAction(e, () => setSettings({...settings, overlayPosition: 'top-right'}))} aria-label="Position overlay top-right"></div>
                <div className="corner-target bottom-left" tabIndex="0" role="button" onClick={() => setSettings({...settings, overlayPosition: 'bottom-left'})} onKeyDown={(e) => handleKeyDownAction(e, () => setSettings({...settings, overlayPosition: 'bottom-left'}))} aria-label="Position overlay bottom-left"></div>
                <div className="corner-target bottom-right" tabIndex="0" role="button" onClick={() => setSettings({...settings, overlayPosition: 'bottom-right'})} onKeyDown={(e) => handleKeyDownAction(e, () => setSettings({...settings, overlayPosition: 'bottom-right'}))} aria-label="Position overlay bottom-right"></div>
                
                <div 
                  className="preview-camera" 
                  style={getCameraStyle()} 
                  onClick={handleShapeClick} 
                  onKeyDown={(e) => handleKeyDownAction(e, handleShapeClick)}
                  tabIndex="0"
                  role="button"
                  title="Click to change shape"
                  aria-label="Change camera shape"
                ></div>
              </div>

              <div className="controls-under">
                <div className="control-row">
                  <div className="hud-control flex-grow">
                    <label>📺 <span className="val-label">{settings.quality}</span></label>
                    <input 
                      type="range" 
                      min="0" max="3" step="1" 
                      aria-label="Recording quality"
                      aria-valuetext={settings.quality}
                      value={qIndex >= 0 ? qIndex : 1}
                      onChange={(e) => setSettings({...settings, quality: qMap[e.target.value]})}
                    />
                  </div>
                  <div className="hud-control flex-grow">
                    <label>📏 <span className="val-label">{settings.overlaySize}%</span></label>
                    <input 
                      type="range" 
                      min="25" max="60" step="1" 
                      aria-label="Camera overlay size"
                      aria-valuetext={`${settings.overlaySize}%`}
                      value={settings.overlaySize}
                      onChange={(e) => setSettings({...settings, overlaySize: parseInt(e.target.value, 10)})}
                    />
                  </div>
                  <div 
                    className="hud-control cursor-pointer justify-center"
                    title="Toggle Microphone" 
                    onClick={() => setSettings({...settings, includeMicrophone: !settings.includeMicrophone})}
                    onKeyDown={(e) => handleKeyDownAction(e, () => setSettings({...settings, includeMicrophone: !settings.includeMicrophone}))}
                    tabIndex="0"
                    role="switch"
                    aria-label="Microphone"
                    aria-checked={settings.includeMicrophone}
                  >
                    {settings.includeMicrophone ? <Mic size={24} color="var(--text-secondary)" /> : <MicOff size={24} color="var(--error-color)" />}
                  </div>
                </div>
              </div>
              
              {startError && <p className="setup-test-error" role="alert">{startError}</p>}
              <button onClick={handleStartRecording} className="btn-record">RECORD</button>
              <button type="button" onClick={() => setStage('test')} className="btn-test-setup">
                <Video size={18} /> Test camera + mic first
              </button>
            </div>
          </div>
        ) : stage === 'test' ? (
          <SetupTestRecorder includeMicrophone={settings.includeMicrophone} onBack={() => setStage('setup')} />
        ) : (
          <div className="screen-recorder-page">
            <div className="video-container">
              <video ref={previewVideoRef} autoPlay muted playsInline></video>
              <div className="video-label">Time: {timer}</div>
            </div>
            <div className="recording-controls">
              <button onClick={handleTogglePause} className="screen-recorder-btn screen-recorder-btn-secondary">
                {isPaused ? <Play size={18} /> : <Pause size={18} />} {isPaused ? 'Resume' : 'Pause'}
              </button>
              <button onClick={handleStopRecording} className="screen-recorder-btn screen-recorder-btn-secondary screen-recorder-btn-error">
                <Square size={18} /> Stop
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};

export default ScreenRecorder;
