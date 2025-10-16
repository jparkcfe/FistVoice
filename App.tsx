import React, { useState, useRef, useEffect, useCallback } from 'react';
import type { NormalizedLandmarkList, Hands as HandsInstance, Results as HandsResults } from '@mediapipe/hands';

// Helper to wait for CDN scripts to load
const waitForGlobal = (name: string, timeout = 10000): Promise<void> => {
    return new Promise((resolve, reject) => {
        let waited = 0;
        const interval = 100;
        const check = () => {
            if ((window as any)[name]) {
                resolve();
            } else if (waited < timeout) {
                waited += interval;
                setTimeout(check, interval);
            } else {
                reject(new Error(`Timed out waiting for ${name} to load.`));
            }
        };
        check();
    });
};

// --- TYPE DEFINITIONS ---
enum HandState {
  OPEN = "OPEN",
  FIST = "FIST",
  PARTIAL = "PARTIAL",
  UNKNOWN = "UNKNOWN",
}

// --- GESTURE RECOGNITION LOGIC ---
// Based on the user's report logic
const isFingerCurled = (landmarks: NormalizedLandmarkList, fingerIndex: 1 | 2 | 3 | 4): boolean => {
    const tipIndex = fingerIndex * 4 + 4;
    const pipIndex = fingerIndex * 4 + 2;
    return landmarks[tipIndex].y > landmarks[pipIndex].y;
};

const isThumbCurled = (landmarks: NormalizedLandmarkList): boolean => {
    const thumbTip = landmarks[4];
    const indexMcp = landmarks[5];
    const pinkyMcp = landmarks[17];

    const handWidth = Math.abs(indexMcp.x - pinkyMcp.x);
    const distance = Math.abs(thumbTip.x - indexMcp.x);
    
    return distance < handWidth * 0.6; // Adjusted threshold for robustness
};

const getHandState = (landmarks: NormalizedLandmarkList): HandState => {
    if (!landmarks || landmarks.length === 0) return HandState.UNKNOWN;
    try {
        const fingersCurled = [
            isThumbCurled(landmarks),
            isFingerCurled(landmarks, 1),
            isFingerCurled(landmarks, 2),
            isFingerCurled(landmarks, 3),
            isFingerCurled(landmarks, 4),
        ];
        const curledCount = fingersCurled.filter(c => c).length;

        if (curledCount >= 4) return HandState.FIST;
        if (curledCount <= 1) return HandState.OPEN;
        return HandState.PARTIAL;
    } catch (e) {
        return HandState.UNKNOWN;
    }
};

// --- GESTURE STATE MANAGEMENT (DEBOUNCING) ---
class GestureStateManager {
    private currentState: HandState = HandState.UNKNOWN;
    private stateBuffer: HandState[] = [];
    private readonly stabilityFrames: number;

    constructor(stabilityFrames = 5) {
        this.stabilityFrames = stabilityFrames;
    }

    update(newState: HandState): { changed: boolean; state: HandState } {
        if (newState === HandState.UNKNOWN || newState === HandState.PARTIAL) {
            return { changed: false, state: this.currentState };
        }

        this.stateBuffer.push(newState);
        if (this.stateBuffer.length > this.stabilityFrames) {
            this.stateBuffer.shift();
        }

        if (this.stateBuffer.length < this.stabilityFrames) {
            return { changed: false, state: this.currentState };
        }

        const isStable = this.stateBuffer.every(s => s === this.stateBuffer[0]);
        const dominantState = this.stateBuffer[0];

        if (isStable && this.currentState !== dominantState) {
            this.currentState = dominantState;
            return { changed: true, state: dominantState };
        }

        return { changed: false, state: this.currentState };
    }
}

// --- UI HELPER COMPONENTS (Defined outside main component) ---
const StatusIndicator: React.FC<{ label: string; value: string; color: string }> = ({ label, value, color }) => (
    <div className="flex justify-between items-center text-lg bg-gray-800 p-3 rounded-lg">
        <span className="font-semibold text-gray-300">{label}</span>
        <span className={`font-bold px-2 py-1 rounded ${color}`}>{value}</span>
    </div>
);

const Icon: React.FC<{ path: string; className?: string }> = ({ path, className = "w-6 h-6" }) => (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className={className}>
        <path d={path} />
    </svg>
);


// --- MAIN APP COMPONENT ---
export default function App() {
    const [isInitialized, setIsInitialized] = useState(false);
    const [statusMessage, setStatusMessage] = useState("Click Start to begin");
    const [activeGesture, setActiveGesture] = useState<HandState>(HandState.UNKNOWN);
    const [isAutotuneActive, setIsAutotuneActive] = useState(false);
    
    const videoRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const handsRef = useRef<HandsInstance | null>(null);
    const cameraRef = useRef<any>(null);

    const audioRefs = useRef<{
        mic?: any;
        pitchShift?: any;
        autoFilter?: any;
        reverb?: any;
    }>({});
    const stateManagerRef = useRef<GestureStateManager>(new GestureStateManager(5));

    const onResults = useCallback((results: HandsResults) => {
        const canvasCtx = canvasRef.current?.getContext('2d');
        if (!canvasCtx || !canvasRef.current || !videoRef.current) return;

        const w = window as any;
        if (!w.drawConnectors || !w.drawLandmarks || !w.HAND_CONNECTIONS) return;

        canvasCtx.save();
        canvasCtx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
        canvasCtx.drawImage(results.image, 0, 0, canvasRef.current.width, canvasRef.current.height);

        let currentHandState = HandState.UNKNOWN;
        if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
            const landmarks = results.multiHandLandmarks[0];
            w.drawConnectors(canvasCtx, landmarks, w.HAND_CONNECTIONS, { color: '#00FF00', lineWidth: 5 });
            w.drawLandmarks(canvasCtx, landmarks, { color: '#FF0000', lineWidth: 2, radius: 5 });
            currentHandState = getHandState(landmarks);
        }
        
        const stateResult = stateManagerRef.current.update(currentHandState);
        if (stateResult.changed) {
            setActiveGesture(stateResult.state);
        }
        canvasCtx.restore();
    }, []);

    const initializeMediaPipe = useCallback(() => {
        setStatusMessage("Initializing Hand Tracking...");
        const w = window as any;
        const hands = new w.Hands({
            locateFile: (file: string) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
        });

        hands.setOptions({
            maxNumHands: 1,
            modelComplexity: 0,
            minDetectionConfidence: 0.7,
            minTrackingConfidence: 0.5,
        });

        hands.onResults(onResults);
        handsRef.current = hands;

        if (videoRef.current) {
             const camera = new w.Camera(videoRef.current, {
                onFrame: async () => {
                    if (videoRef.current) {
                        await hands.send({ image: videoRef.current });
                    }
                },
                width: 640,
                height: 360
            });
            camera.start();
            cameraRef.current = camera;
        }
    }, [onResults]);
    
    const initializeAudio = async () => {
        setStatusMessage("Initializing Audio...");
        const Tone = (window as any).Tone;
        await Tone.start();

        const mic = new Tone.UserMedia();
        const pitchShift = new Tone.PitchShift({ pitch: 5, wet: 0 });
        const autoFilter = new Tone.AutoFilter({ frequency: 4, depth: 0.6 }).stop();
        const reverb = new Tone.Reverb({ decay: 1.5, wet: 0.2 });

        mic.connect(pitchShift);
        pitchShift.connect(autoFilter);
        autoFilter.connect(reverb);
        reverb.toDestination();
        
        await mic.open();

        audioRefs.current = { mic, pitchShift, autoFilter, reverb };
    };

    const handleStart = async () => {
        setStatusMessage("Loading libraries...");
        try {
            await Promise.all([
                waitForGlobal('Tone'),
                waitForGlobal('Hands'),
                waitForGlobal('Camera'),
                waitForGlobal('drawConnectors'),
                waitForGlobal('drawLandmarks'),
                waitForGlobal('HAND_CONNECTIONS'),
            ]);
            
            setStatusMessage("Requesting permissions...");
            await initializeAudio();
            initializeMediaPipe();
            setStatusMessage("System Active");
            setIsInitialized(true);
        } catch (error) {
            console.error("Failed to start:", error);
            const errorMessage = error instanceof Error ? error.message : "Could not initialize. Please refresh.";
            setStatusMessage(`Error: ${errorMessage}`);
        }
    };
    
    useEffect(() => {
        if (activeGesture === HandState.FIST) {
            setIsAutotuneActive(true);
            if (audioRefs.current.pitchShift) {
                audioRefs.current.pitchShift.wet.rampTo(1, 0.1);
                audioRefs.current.autoFilter?.start();
                audioRefs.current.reverb.wet.rampTo(0.4, 0.1);
            }
        } else if (activeGesture === HandState.OPEN) {
            setIsAutotuneActive(false);
            if (audioRefs.current.pitchShift) {
                audioRefs.current.pitchShift.wet.rampTo(0, 0.1);
                audioRefs.current.autoFilter?.stop();
                audioRefs.current.reverb.wet.rampTo(0.2, 0.1);
            }
        }
    }, [activeGesture]);

    useEffect(() => {
        return () => {
            cameraRef.current?.stop();
            handsRef.current?.close();
            audioRefs.current.mic?.close();
        };
    }, []);

    const gestureColor = activeGesture === HandState.FIST ? 'text-green-400' : activeGesture === HandState.OPEN ? 'text-blue-400' : 'text-gray-500';

    return (
        <div className="min-h-screen bg-gray-900 flex flex-col items-center justify-center p-4 font-sans">
            <header className="w-full max-w-5xl text-center mb-6">
                <h1 className="text-4xl md:text-5xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-purple-400 to-pink-600">
                    Hand Gesture Autotune
                </h1>
                <p className="text-gray-400 mt-2 text-lg">Control your voice with a wave of your hand.</p>
            </header>

            <main className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 bg-black rounded-xl shadow-2xl overflow-hidden border-2 border-gray-700 relative aspect-video">
                    <video ref={videoRef} className="hidden"></video>
                    <canvas ref={canvasRef} width="640" height="360" className="w-full h-full object-cover transform -scale-x-100"></canvas>
                    {!isInitialized && (
                        <div className="absolute inset-0 bg-black bg-opacity-70 flex items-center justify-center">
                            <button
                                onClick={handleStart}
                                className="px-8 py-4 bg-gradient-to-r from-purple-500 to-pink-500 text-white font-bold text-xl rounded-lg shadow-lg hover:scale-105 transform transition-transform duration-300 flex items-center gap-3"
                            >
                                <Icon path="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.348a1.125 1.125 0 010 1.972l-11.54 6.347a1.125 1.125 0 01-1.667-.985V5.653z" />
                                Start System
                            </button>
                        </div>
                    )}
                </div>

                <div className="lg:col-span-1 bg-gray-800 bg-opacity-50 p-6 rounded-xl shadow-2xl border border-gray-700 flex flex-col justify-center space-y-4">
                    <StatusIndicator 
                        label="System Status" 
                        value={statusMessage}
                        color="text-yellow-300" 
                    />
                    <StatusIndicator
                        label="Detected Gesture"
                        value={activeGesture}
                        color={gestureColor}
                    />
                    <StatusIndicator
                        label="Autotune Effect"
                        value={isAutotuneActive ? "ACTIVE" : "INACTIVE"}
                        color={isAutotuneActive ? "bg-green-500 text-white" : "bg-gray-600 text-gray-300"}
                    />
                     <div className="text-center text-gray-400 pt-4">
                        <p><strong className="text-white">Fist:</strong> Activate Autotune</p>
                        <p><strong className="text-white">Open Hand:</strong> Deactivate Autotune</p>
                    </div>
                </div>
            </main>
             <footer className="text-gray-500 text-sm mt-8">
                Powered by MediaPipe, Tone.js, and React
            </footer>
        </div>
    );
}