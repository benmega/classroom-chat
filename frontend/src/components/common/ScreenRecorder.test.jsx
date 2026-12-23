import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import ScreenRecorder from './ScreenRecorder';
import { showConfirm } from '../../utils/confirm';
import toast from 'react-hot-toast';

vi.mock('../../utils/confirm', () => ({ showConfirm: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: vi.fn() }));

const renderRecorder = () => render(
    <ScreenRecorder isOpen onClose={vi.fn()} onRecordingComplete={vi.fn()} />
);

describe('ScreenRecorder setup controls', () => {
    it('names the quality slider and reads its value as a quality name, not an index', () => {
        renderRecorder();
        const slider = screen.getByRole('slider', { name: 'Recording quality' });

        expect(slider).toHaveAttribute('aria-valuetext', '720p');

        fireEvent.change(slider, { target: { value: '3' } });
        expect(slider).toHaveAttribute('aria-valuetext', '1440p');
    });

    it('names the camera size slider and reads its value as a percentage', () => {
        renderRecorder();
        const slider = screen.getByRole('slider', { name: 'Camera overlay size' });

        expect(slider).toHaveAttribute('aria-valuetext', '40%');

        fireEvent.change(slider, { target: { value: '55' } });
        expect(slider).toHaveAttribute('aria-valuetext', '55%');
    });

    it('names the microphone switch and keeps its state', () => {
        renderRecorder();
        const mic = screen.getByRole('switch', { name: 'Microphone' });

        expect(mic).toHaveAttribute('aria-checked', 'true');
        fireEvent.click(mic);
        expect(mic).toHaveAttribute('aria-checked', 'false');
    });

    it('lets the keyboard flip the microphone switch', () => {
        renderRecorder();
        const mic = screen.getByRole('switch', { name: 'Microphone' });

        fireEvent.keyDown(mic, { key: ' ' });

        expect(mic).toHaveAttribute('aria-checked', 'false');
    });
});

describe('ScreenRecorder page scroll lock', () => {
    afterEach(() => {
        document.body.style.overflow = '';
    });

    // Inside the signed-in shell a stylesheet rule already computes body to hidden. Restoring that computed
    // value as an inline style would leave every later page (sign-in, landing) unable to scroll.
    it('leaves no inline overflow behind when a stylesheet already hides the body', () => {
        const sheet = document.createElement('style');
        sheet.textContent = 'body { overflow: hidden; }';
        document.head.appendChild(sheet);
        try {
            expect(window.getComputedStyle(document.body).overflow).toBe('hidden');
            const { unmount } = renderRecorder();
            expect(document.body.style.overflow).toBe('hidden');

            unmount();

            expect(document.body.style.overflow).toBe('');
        } finally {
            sheet.remove();
        }
    });

    it('restores an inline overflow that was set before it opened', () => {
        document.body.style.overflow = 'auto';
        const { unmount } = renderRecorder();
        expect(document.body.style.overflow).toBe('hidden');

        unmount();

        expect(document.body.style.overflow).toBe('auto');
    });
});


describe('ScreenRecorder start and close', () => {
    const originals = {};
    const stubs = ['MediaStream', 'MediaRecorder'];
    let recorders;
    let screenTrack;
    let canvasTrack;

    const stubBrowser = (getDisplayMedia) => {
        screenTrack = { stop: vi.fn(), getSettings: () => ({ width: 1280, height: 720 }) };
        canvasTrack = { stop: vi.fn() };
        recorders = [];
        stubs.forEach((name) => { originals[name] = globalThis[name]; });
        globalThis.MediaStream = function MediaStream() {
            this.getTracks = () => [canvasTrack];
            this.getVideoTracks = () => [canvasTrack];
            this.getAudioTracks = () => [];
        };
        globalThis.MediaRecorder = class {
            static isTypeSupported() { return false; }
            constructor() { this.state = 'inactive'; recorders.push(this); }
            start() { this.state = 'recording'; }
            stop() { this.state = 'inactive'; if (this.onstop) this.onstop(); }
        };
        originals.mediaDevices = navigator.mediaDevices;
        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: {
                getDisplayMedia,
                getUserMedia: vi.fn().mockRejectedValue(new Error('no camera')),
            },
        });
        originals.srcObject = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
        Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true, writable: true, value: null });
        originals.play = HTMLMediaElement.prototype.play;
        originals.pause = HTMLMediaElement.prototype.pause;
        originals.getContext = HTMLCanvasElement.prototype.getContext;
        originals.captureStream = HTMLCanvasElement.prototype.captureStream;
        HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
        HTMLMediaElement.prototype.pause = vi.fn();
        HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn() }));
        HTMLCanvasElement.prototype.captureStream = vi.fn(() => new globalThis.MediaStream());
    };

    afterEach(() => {
        stubs.forEach((name) => { globalThis[name] = originals[name]; });
        if (originals.mediaDevices !== undefined) {
            Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originals.mediaDevices });
        }
        if (originals.srcObject) {
            Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', originals.srcObject);
            originals.srcObject = null;
        }
        if (originals.play) {
            HTMLMediaElement.prototype.play = originals.play;
            HTMLMediaElement.prototype.pause = originals.pause;
            HTMLCanvasElement.prototype.getContext = originals.getContext;
            HTMLCanvasElement.prototype.captureStream = originals.captureStream;
        }
        vi.clearAllMocks();
    });

    const recordingProps = () => ({ onClose: vi.fn(), onRecordingComplete: vi.fn() });

    it('returns to setup with a plain message when the share picker is cancelled', async () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
        stubBrowser(vi.fn().mockRejectedValue(denied));
        render(<ScreenRecorder isOpen {...recordingProps()} />);

        fireEvent.click(screen.getByRole('button', { name: 'RECORD' }));

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Screen sharing was cancelled');
        expect(alert).not.toHaveTextContent('Permission denied');
        expect(screen.getByRole('button', { name: 'RECORD' })).toBeInTheDocument();
        consoleError.mockRestore();
    });

    const startTake = async (props) => {
        stubBrowser(vi.fn().mockResolvedValue({
            getTracks: () => [screenTrack],
            getVideoTracks: () => [screenTrack],
        }));
        render(<ScreenRecorder isOpen {...props} />);
        fireEvent.click(screen.getByRole('button', { name: 'RECORD' }));
        await waitFor(() => expect(recorders[0]?.state).toBe('recording'));
    };

    it('keeps the camera when only the microphone is refused', async () => {
        stubBrowser(vi.fn().mockResolvedValue({
            getTracks: () => [screenTrack],
            getVideoTracks: () => [screenTrack],
        }));
        const camStream = { getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] };
        navigator.mediaDevices.getUserMedia
            .mockReset()
            .mockRejectedValueOnce(new Error('no mic'))
            .mockResolvedValueOnce(camStream);
        render(<ScreenRecorder isOpen {...recordingProps()} />);

        fireEvent.click(screen.getByRole('button', { name: 'RECORD' }));
        await waitFor(() => expect(recorders[0]?.state).toBe('recording'));

        expect(navigator.mediaDevices.getUserMedia).toHaveBeenLastCalledWith({ video: { width: 640, height: 480 } });
        expect(toast).toHaveBeenCalledWith('Microphone unavailable, recording without sound');
    });

    it('says so when no camera can be used', async () => {
        await startTake(recordingProps());

        expect(toast).toHaveBeenCalledWith('Camera unavailable, recording screen only');
    });

    it('returns focus to the opener when the dialog closes', () => {
        const opener = document.createElement('button');
        document.body.appendChild(opener);
        opener.focus();
        const props = recordingProps();
        const { rerender } = render(<ScreenRecorder isOpen {...props} />);
        expect(opener).not.toHaveFocus();

        rerender(<ScreenRecorder isOpen={false} {...props} />);

        expect(opener).toHaveFocus();
        opener.remove();
    });

    it('ignores Escape and the backdrop while recording', async () => {
        const props = recordingProps();
        await startTake(props);

        fireEvent.keyDown(document, { key: 'Escape' });
        fireEvent.click(document.querySelector('.screen-recorder-modal-overlay'));

        expect(props.onClose).not.toHaveBeenCalled();
        expect(recorders[0].state).toBe('recording');
    });

    it('keeps recording when the discard prompt is declined', async () => {
        showConfirm.mockResolvedValue(false);
        const props = recordingProps();
        await startTake(props);

        fireEvent.click(screen.getByRole('button', { name: 'Close recorder' }));

        await waitFor(() => expect(showConfirm).toHaveBeenCalled());
        expect(props.onClose).not.toHaveBeenCalled();
        expect(recorders[0].state).toBe('recording');
    });

    it('stops the recorder and every track when the discard prompt is accepted', async () => {
        showConfirm.mockResolvedValue(true);
        const props = recordingProps();
        await startTake(props);

        fireEvent.click(screen.getByRole('button', { name: 'Close recorder' }));

        await waitFor(() => expect(props.onClose).toHaveBeenCalled());
        expect(recorders[0].state).toBe('inactive');
        expect(screenTrack.stop).toHaveBeenCalled();
        expect(canvasTrack.stop).toHaveBeenCalled();
        expect(props.onRecordingComplete).not.toHaveBeenCalled();
    });

    it('closes without a prompt before anything is recording', () => {
        const props = recordingProps();
        render(<ScreenRecorder isOpen {...props} />);

        fireEvent.click(screen.getByRole('button', { name: 'Close recorder' }));

        expect(showConfirm).not.toHaveBeenCalled();
        return waitFor(() => expect(props.onClose).toHaveBeenCalled());
    });
});

describe('ScreenRecorder accessibility', () => {
    it('says which corner and shape are chosen', () => {
        renderRecorder();
        const corner = (name) => screen.getByRole('button', { name: `Position overlay ${name}` });

        expect(corner('bottom-left')).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(corner('top-right'));
        expect(corner('top-right')).toHaveAttribute('aria-pressed', 'true');
        expect(corner('bottom-left')).toHaveAttribute('aria-pressed', 'false');

        fireEvent.click(screen.getByRole('button', { name: 'Change camera shape, now circle' }));
        expect(screen.getByRole('button', { name: 'Change camera shape, now rectangle' })).toBeInTheDocument();
    });

    it('keeps focus in the dialog when the stage changes', async () => {
        renderRecorder();
        const record = screen.getByRole('button', { name: 'RECORD' });
        record.focus();
        fireEvent.click(record);

        expect(screen.getByRole('button', { name: 'Pause' })).toHaveFocus();
        // No screen capture here, so the start fails and the setup panel comes back
        await waitFor(() => expect(screen.getByRole('button', { name: 'RECORD' })).toHaveFocus());
    });

    it('announces the recording status in a live region', async () => {
        renderRecorder();
        const status = screen.getByRole('status');
        expect(status).toBeEmptyDOMElement();

        const getDisplayMedia = vi.fn(() => new Promise(() => {}));
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } });
        try {
            fireEvent.click(screen.getByRole('button', { name: 'RECORD' }));
            await waitFor(() => expect(status).toHaveTextContent('Initializing...'));
        } finally {
            delete navigator.mediaDevices;
        }
    });
});
