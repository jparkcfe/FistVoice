# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Real-time Autotune with Hand Tracking is a React application that uses webcam hand gestures to control a real-time autotune effect on voice input. A closed fist activates the autotune effect, while an open hand outputs the original voice.

**Key Technologies:**
- React 19.2 with TypeScript
- Vite (build tool and dev server)
- MediaPipe Hands (hand tracking via CDN)
- Tone.js (audio processing)
- Tailwind CSS (loaded via CDN)

## Development Commands

**Start dev server:**
```bash
npm run dev
```
Server runs on `http://0.0.0.0:3000`

**Build for production:**
```bash
npm run build
```

**Preview production build:**
```bash
npm preview
```

**Install dependencies:**
```bash
npm install
```

## Setup Requirements

The app requires a `GEMINI_API_KEY` environment variable set in `.env.local`, though the current implementation doesn't actively use it (it's configured in vite.config.ts but not referenced in App.tsx).

The application requires both **camera** and **microphone** permissions to function.

## Architecture

### Single-Component Structure

This is a single-page application with all logic contained in `App.tsx`. There are no separate routes or pages.

**Entry point:** `index.tsx` → `App.tsx`

### CDN Dependencies

The app loads several critical libraries via CDN in `index.html`:
- MediaPipe Hands, Camera Utils, and Drawing Utils
- Tone.js (v14.7.77)
- Tailwind CSS
- React 19.2 (via importmap using aistudiocdn.com)

**Important:** The app uses a `waitForGlobal()` helper in App.tsx:5-21 to ensure CDN scripts are loaded before initialization. Any new CDN dependencies must also be awaited.

### Hand Gesture Recognition System

**Gesture Detection (App.tsx:33-68):**
- `isFingerCurled()` - Detects if index/middle/ring/pinky fingers are curled (compares tip Y vs PIP Y)
- `isThumbCurled()` - Detects thumb curl using distance from index MCP relative to hand width
- `getHandState()` - Aggregates finger states into `HandState` enum: `FIST`, `OPEN`, `PARTIAL`, or `UNKNOWN`

**Gesture Stabilization (App.tsx:71-104):**
The `GestureStateManager` class implements debouncing to prevent jittery state transitions:
- Maintains a buffer of the last 5 frames (configurable `stabilityFrames`)
- Only triggers a state change when all frames in the buffer are identical
- Ignores `PARTIAL` and `UNKNOWN` states to maintain stability

### Audio Processing Pipeline

**Audio chain (App.tsx:199-218):**
```
Microphone → PitchShift → AutoFilter → Reverb → Destination
```

**Effect parameters:**
- `PitchShift`: +5 semitones, wet/dry controlled by gesture
- `AutoFilter`: 4Hz frequency, 0.6 depth, starts/stops with gesture
- `Reverb`: 1.5s decay, wet level varies (0.2 inactive, 0.4 active)

**Gesture-to-Audio mapping (App.tsx:244-260):**
- `FIST`: Ramps pitch shift wet to 1.0, starts auto filter, increases reverb
- `OPEN`: Ramps pitch shift wet to 0.0, stops auto filter, decreases reverb
- Transitions use 0.1s ramp time for smoothness

### MediaPipe Configuration

Hand tracking settings (App.tsx:174-179):
- `maxNumHands: 1` - Single hand tracking
- `modelComplexity: 0` - Fastest model for real-time performance
- `minDetectionConfidence: 0.7`
- `minTrackingConfidence: 0.5`
- Video dimensions: 640x360

### State Management

The app uses React hooks exclusively (no external state management):
- `useRef` for MediaPipe instances, camera, audio nodes, and gesture state manager
- `useState` for UI state (initialization, status messages, active gesture, autotune status)
- `useCallback` for memoized handlers (onResults, initializeMediaPipe)
- `useEffect` for gesture-to-audio mapping and cleanup

## Key Implementation Details

**Canvas rendering (App.tsx:141-164):**
- The canvas is flipped horizontally via CSS: `transform -scale-x-100`
- Drawing uses MediaPipe's global utilities: `drawConnectors`, `drawLandmarks`, `HAND_CONNECTIONS`
- Hand landmarks and connections are drawn on every frame from `onResults` callback

**Initialization flow (App.tsx:220-242):**
1. Wait for CDN globals to load (Tone, Hands, Camera, drawing utils)
2. Initialize audio (request microphone permission, set up audio chain)
3. Initialize MediaPipe (request camera permission, start hand tracking)
4. Set system status to "Active"

**Path alias:**
TypeScript and Vite are configured with `@/` pointing to the project root directory.
