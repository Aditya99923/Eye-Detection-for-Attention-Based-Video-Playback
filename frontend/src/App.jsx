import React, { useState, useEffect, useRef } from 'react';
import io from 'socket.io-client';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Activity,
  Terminal,
  RotateCcw,
  Upload,
  Film,
  History,
  Save,
  X,
  Trash2,
  Database,
} from 'lucide-react';

const API_BASE = 'http://localhost:5000';
const socket = io(API_BASE);

const ONLINE_SAMPLE_URL = 'https://www.w3schools.com/html/mov_bbb.mp4';

const REASON_LABELS = {
  focused: 'Attentive',
  eyes_closed: 'Eyes Closed / Drowsy',
  looking_sideways: 'Looking Sideways',
  looking_up_down: 'Looking Up / Down',
  no_face_detected: 'No Face Detected',
};

const formatDuration = (sec = 0) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
};

export default function App() {
  const [isConnected, setIsConnected] = useState(socket.connected);
  const [isDistracted, setIsDistracted] = useState(false);
  const [autoResume, setAutoResume] = useState(true);
  const [videoSrc, setVideoSrc] = useState(null);
  const [videoName, setVideoName] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [sessions, setSessions] = useState([]);
  const [dbConnected, setDbConnected] = useState(false);
  const [latestSummary, setLatestSummary] = useState(null);

  const [telemetry, setTelemetry] = useState({
    status: 'focused',
    reason: 'focused',
    ear: 0,
    yaw: 0,
    pitch: 0,
    distracted_streak: 0,
    focusScore: 100,
    distractionCount: 0,
  });

  const [logs, setLogs] = useState([
    {
      time: new Date().toLocaleTimeString(),
      message: 'System initialized. Upload a local video to begin.',
    },
  ]);

  const videoRef = useRef(null);
  const webcamRef = useRef(null);
  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);
  const objectUrlRef = useRef(null);
  const autoResumeRef = useRef(autoResume);
  const wasPlayingRef = useRef(false);
  const pausedBySystemRef = useRef(false);
  const isTrackingRef = useRef(false);
  const sessionStartedRef = useRef(false);
  const videoNameRef = useRef('');

  useEffect(() => {
    autoResumeRef.current = autoResume;
  }, [autoResume]);

  useEffect(() => {
    videoNameRef.current = videoName;
  }, [videoName]);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
    };
  }, []);

  const addLog = (message) => {
    setLogs((prev) => [
      { time: new Date().toLocaleTimeString(), message },
      ...prev.slice(0, 6),
    ]);
  };

  const fetchSessions = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/sessions`);
      const data = await res.json();
      setDbConnected(Boolean(data.dbConnected));
      setSessions(data.sessions || []);
    } catch (error) {
      addLog('Could not fetch session history from Node server.');
    }
  };

  const deleteSession = async (id) => {
    try {
      await fetch(`${API_BASE}/api/sessions/${id}`, { method: 'DELETE' });
      setSessions((prev) => prev.filter((s) => s._id !== id));
      if (latestSummary?._id === id) setLatestSummary(null);
    } catch (error) {
      addLog('Failed to delete session.');
    }
  };

  const handleOpenHistory = () => {
    setShowHistory(true);
    fetchSessions();
  };

  const handleEndSession = () => {
    if (!sessionStartedRef.current) return;
    isTrackingRef.current = false;
    sessionStartedRef.current = false;
    setSessionActive(false);
    if (videoRef.current && !videoRef.current.paused) {
      pausedBySystemRef.current = true;
      videoRef.current.pause();
    }
    socket.emit('end_session');
  };

  const loadLocalVideo = (file) => {
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      addLog('Unsupported file. Please select a video (.mp4, .webm, .mkv).');
      return;
    }

    if (sessionStartedRef.current) {
      socket.emit('end_session');
    }

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
    }

    const blobUrl = URL.createObjectURL(file);
    objectUrlRef.current = blobUrl;
    setVideoSrc(blobUrl);
    setVideoName(file.name);
    setIsDistracted(false);
    setSessionActive(false);
    isTrackingRef.current = false;
    sessionStartedRef.current = false;
    setTelemetry((prev) => ({ ...prev, focusScore: 100, distractionCount: 0 }));
    socket.emit('reset_state');
    addLog(`Loaded local video: ${file.name}`);
  };

  const handleFileInputChange = (e) => {
    const file = e.target.files?.[0];
    loadLocalVideo(file);
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    loadLocalVideo(file);
  };

  const handleLoadOnlineSample = () => {
    if (sessionStartedRef.current) {
      socket.emit('end_session');
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setVideoSrc(ONLINE_SAMPLE_URL);
    setVideoName('Sample Clip (Online)');
    setIsDistracted(false);
    setSessionActive(false);
    isTrackingRef.current = false;
    sessionStartedRef.current = false;
    setTelemetry((prev) => ({ ...prev, focusScore: 100, distractionCount: 0 }));
    socket.emit('reset_state');
    addLog('Loaded online sample video.');
  };

  const handleVideoPlay = () => {
    pausedBySystemRef.current = false;
    isTrackingRef.current = true;
    if (!sessionStartedRef.current) {
      sessionStartedRef.current = true;
      setSessionActive(true);
      socket.emit('start_session', {
        videoName: videoNameRef.current || 'Lecture Video',
      });
      addLog('Proctoring session started.');
    }
  };

  const handleVideoPause = () => {
    if (!pausedBySystemRef.current) {
      isTrackingRef.current = false;
    }
  };

  const handleVideoEnded = () => {
    if (sessionStartedRef.current) {
      isTrackingRef.current = false;
      sessionStartedRef.current = false;
      setSessionActive(false);
      socket.emit('end_session');
      addLog('Video finished — saving session report.');
    }
  };

  useEffect(() => {
    let activeStream = null;
    navigator.mediaDevices
      .getUserMedia({ video: true })
      .then((stream) => {
        activeStream = stream;
        if (webcamRef.current) {
          webcamRef.current.srcObject = stream;
        }
      })
      .catch((err) => {
        console.error('Error accessing webcam:', err);
        addLog('Webcam access denied or unavailable.');
      });

    return () => {
      if (activeStream) {
        activeStream.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  useEffect(() => {
    const handleConnect = () => {
      setIsConnected(true);
      addLog('Connected to Node.js relay server.');
      fetchSessions();
    };

    const handleDisconnect = () => {
      setIsConnected(false);
      addLog('Disconnected from relay server.');
    };

    const handleTelemetry = (data) => {
      setTelemetry((prev) => ({ ...prev, ...data }));
    };

    const handlePause = (data) => {
      const reasonText = REASON_LABELS[data?.reason] || 'Distraction';
      setIsDistracted(true);
      addLog(
        `Paused: ${reasonText} (EAR ${data?.ear ?? 0}, Yaw ${data?.yaw ?? 0}°)`
      );

      if (videoRef.current) {
        wasPlayingRef.current = !videoRef.current.paused;
        pausedBySystemRef.current = true;
        videoRef.current.pause();
      }
    };

    const handleResume = () => {
      if (!autoResumeRef.current) return;

      setIsDistracted(false);
      addLog('Focus regained — auto-resuming playback.');

      if (videoRef.current && wasPlayingRef.current) {
        pausedBySystemRef.current = false;
        videoRef.current.play().catch(() => {});
      }
    };

    const handleSessionSaved = (savedDoc) => {
      setLatestSummary(savedDoc);
      setShowHistory(true);
      fetchSessions();
      addLog(`Session saved — Focus Score: ${savedDoc.focusScore}%`);
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('telemetry_update', handleTelemetry);
    socket.on('pause_video', handlePause);
    socket.on('resume_video', handleResume);
    socket.on('session_saved', handleSessionSaved);

    fetchSessions();

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('telemetry_update', handleTelemetry);
      socket.off('pause_video', handlePause);
      socket.off('resume_video', handleResume);
      socket.off('session_saved', handleSessionSaved);
    };
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      if (webcamRef.current && canvasRef.current) {
        const video = webcamRef.current;
        const canvas = canvasRef.current;

        if (video.videoWidth === 0) return;

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;

        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        const base64Image = canvas.toDataURL('image/jpeg', 0.75);
        socket.emit('stream_frame', {
          image: base64Image,
          isTracking: isTrackingRef.current,
        });
      }
    }, 300);

    return () => clearInterval(interval);
  }, []);

  const handleManualPlay = () => {
    setIsDistracted(false);
    pausedBySystemRef.current = false;
    socket.emit('reset_state');
    addLog('User manually resumed playback.');
    if (videoRef.current) {
      videoRef.current.play().catch(() => {});
    }
  };

  const earAlert = telemetry.ear > 0 && telemetry.ear < 0.22;
  const yawAlert = Math.abs(telemetry.yaw) > 25;
  const pitchAlert = Math.abs(telemetry.pitch) > 20;
  const reasonLabel = REASON_LABELS[telemetry.reason] || 'Monitoring';
  const focusScore = telemetry.focusScore ?? 100;

  return (
    <div className="h-screen w-full bg-slate-950 text-white p-4 flex flex-col overflow-hidden font-sans">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*"
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Header */}
      <header className="mb-3 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold bg-gradient-to-r from-blue-400 to-emerald-400 bg-clip-text text-transparent">
            Attention-Based Video Proctoring
          </h1>
          <p className="text-slate-400 text-xs mt-0.5 truncate">
            {videoName
              ? `Now Playing: ${videoName}`
              : 'Final Year B.Tech Project Demo — Offline Ready'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/50 text-emerald-300 text-xs font-medium transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{videoSrc ? 'Change Video' : 'Upload Video'}</span>
          </button>

          {sessionActive && (
            <button
              onClick={handleEndSession}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/50 text-amber-300 text-xs font-medium transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>End & Save</span>
            </button>
          )}

          <button
            onClick={handleOpenHistory}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            <span>Reports</span>
          </button>

          <button
            onClick={() => {
              const next = !autoResume;
              setAutoResume(next);
              addLog(`Auto-resume ${next ? 'enabled' : 'disabled'}.`);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors cursor-pointer ${
              autoResume
                ? 'bg-blue-950/60 border-blue-500/50 text-blue-300'
                : 'bg-slate-900 border-slate-700 text-slate-400'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Auto-Resume: {autoResume ? 'ON' : 'OFF'}</span>
          </button>

          <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-900 rounded-full border border-slate-800">
            <div
              className={`w-2 h-2 rounded-full ${
                isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'
              }`}
            />
            <span className="text-xs font-medium text-slate-300 uppercase tracking-wider">
              {isConnected ? 'Online' : 'Offline'}
            </span>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 flex gap-4 min-h-0">
        {/* Left: Main Video Player / Offline Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`flex-[2] xl:flex-[3] relative rounded-2xl overflow-hidden bg-slate-900 border shadow-2xl flex flex-col justify-center transition-colors ${
            isDragging
              ? 'border-emerald-400 bg-emerald-950/20'
              : 'border-slate-800'
          }`}
        >
          {videoSrc ? (
            <video
              key={videoSrc}
              ref={videoRef}
              onPlay={handleVideoPlay}
              onPause={handleVideoPause}
              onEnded={handleVideoEnded}
              className="w-full h-full object-contain bg-black"
              controls
              src={videoSrc}
            />
          ) : (
            <div className="flex flex-col items-center justify-center p-8 text-center">
              <div className="w-16 h-16 rounded-2xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mb-4">
                <Film className="w-8 h-8 text-blue-400" />
              </div>
              <h2 className="text-xl font-semibold text-white mb-1">
                Load a Lecture Video
              </h2>
              <p className="text-slate-400 text-sm max-w-md mb-6">
                Drag and drop an MP4 or WebM file here, or choose one from your
                laptop to run completely offline.
              </p>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 rounded-lg text-sm font-semibold transition-colors flex items-center gap-2 cursor-pointer"
                >
                  <Upload className="w-4 h-4" /> Choose Local Video
                </button>
                <button
                  onClick={handleLoadOnlineSample}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-sm font-medium text-slate-300 transition-colors cursor-pointer"
                >
                  Use Online Sample
                </button>
              </div>
            </div>
          )}

          {videoSrc && isDistracted && (
            <div className="absolute inset-0 bg-red-950/85 backdrop-blur-sm flex flex-col items-center justify-center z-10 p-6 text-center">
              <AlertCircle className="w-16 h-16 text-red-500 mb-3 animate-bounce" />
              <h2 className="text-3xl font-bold text-white mb-1">
                Attention Lost
              </h2>
              <p className="text-red-200 text-sm mb-1">
                Reason:{' '}
                <span className="font-semibold text-white">{reasonLabel}</span>
              </p>
              <p className="text-slate-300 text-xs mb-5">
                {autoResume
                  ? 'Look back at the screen to auto-resume, or click below.'
                  : 'Click below once you are ready to resume.'}
              </p>
              <button
                onClick={handleManualPlay}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-500 rounded-lg text-sm font-semibold transition-colors flex items-center gap-2 cursor-pointer"
              >
                <Eye className="w-4 h-4" /> I am paying attention
              </button>
            </div>
          )}
        </div>

        {/* Right: Sidebar */}
        <div className="flex-[1] flex flex-col gap-3 min-h-0">
          {/* Status + Focus Score Card */}
          <div
            className={`shrink-0 p-3.5 rounded-2xl border transition-all duration-300 ${
              isDistracted
                ? 'bg-red-950/50 border-red-500/50 shadow-[0_0_20px_rgba(239,68,68,0.2)]'
                : 'bg-emerald-950/50 border-emerald-500/50 shadow-[0_0_20px_rgba(16,185,129,0.1)]'
            }`}
          >
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-300">
                  User Status
                </span>
                <p
                  className={`text-2xl font-bold leading-tight ${
                    isDistracted ? 'text-red-500' : 'text-emerald-400'
                  }`}
                >
                  {isDistracted ? 'DISTRACTED' : 'FOCUSED'}
                </p>
                <p className="text-xs text-slate-300 mt-0.5">{reasonLabel}</p>
              </div>
              {isDistracted ? (
                <EyeOff className="w-9 h-9 text-red-500 shrink-0" />
              ) : (
                <Eye className="w-9 h-9 text-emerald-400 shrink-0" />
              )}
            </div>

            {/* Live Focus Score Bar */}
            <div className="mt-3 pt-2.5 border-t border-white/10">
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-slate-300">Session Focus Score</span>
                <span className="font-mono font-semibold text-white">
                  {focusScore}% ({telemetry.distractionCount} alerts)
                </span>
              </div>
              <div className="w-full h-1.5 bg-slate-900/80 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    focusScore >= 80
                      ? 'bg-emerald-400'
                      : focusScore >= 50
                      ? 'bg-amber-400'
                      : 'bg-red-500'
                  }`}
                  style={{ width: `${focusScore}%` }}
                />
              </div>
            </div>
          </div>

          {/* Live Biometric Metrics Strip */}
          <div className="shrink-0 grid grid-cols-3 gap-2">
            <div
              className={`p-2 rounded-xl border text-center ${
                earAlert
                  ? 'bg-red-950/50 border-red-500/50 text-red-300'
                  : 'bg-slate-900 border-slate-800 text-slate-200'
              }`}
            >
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                EAR
              </div>
              <div className="text-base font-mono font-bold mt-0.5">
                {telemetry.ear.toFixed(2)}
              </div>
            </div>

            <div
              className={`p-2 rounded-xl border text-center ${
                yawAlert
                  ? 'bg-red-950/50 border-red-500/50 text-red-300'
                  : 'bg-slate-900 border-slate-800 text-slate-200'
              }`}
            >
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Yaw
              </div>
              <div className="text-base font-mono font-bold mt-0.5">
                {telemetry.yaw.toFixed(1)}°
              </div>
            </div>

            <div
              className={`p-2 rounded-xl border text-center ${
                pitchAlert
                  ? 'bg-red-950/50 border-red-500/50 text-red-300'
                  : 'bg-slate-900 border-slate-800 text-slate-200'
              }`}
            >
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Pitch
              </div>
              <div className="text-base font-mono font-bold mt-0.5">
                {telemetry.pitch.toFixed(1)}°
              </div>
            </div>
          </div>

          {/* Webcam Telemetry Feed */}
          <div className="flex-1 flex flex-col p-3.5 rounded-2xl bg-slate-900 border border-slate-800 min-h-0">
            <div className="flex items-center justify-between mb-2 text-slate-400 shrink-0">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4" />
                <span className="text-xs font-medium uppercase tracking-wider">
                  Live Telemetry Feed
                </span>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                Streak: {telemetry.distracted_streak}/6
              </span>
            </div>
            <div className="flex-1 relative rounded-lg overflow-hidden bg-black border border-slate-700 min-h-0">
              <video
                ref={webcamRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover opacity-85"
              />
              <div className="absolute inset-0 border-2 border-blue-500/30 rounded-lg pointer-events-none" />
              <div className="absolute top-0 left-0 w-full h-1 bg-blue-500/50 shadow-[0_0_10px_#3b82f6] animate-[scan_3s_ease-in-out_infinite]" />
            </div>
            <canvas ref={canvasRef} className="hidden" />
          </div>

          {/* System Event Log */}
          <div className="h-32 shrink-0 p-3.5 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col">
            <div className="flex items-center gap-2 mb-2 text-slate-400 shrink-0">
              <Terminal className="w-4 h-4" />
              <span className="text-xs font-medium uppercase tracking-wider">
                System Event Log
              </span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1.5 font-mono text-xs pr-1">
              {logs.map((log, i) => (
                <div
                  key={i}
                  className={`flex gap-2 ${
                    i === 0 ? 'text-blue-400' : 'text-slate-500'
                  }`}
                >
                  <span className="shrink-0">[{log.time}]</span>
                  <span className="break-words">{log.message}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Session Reports & MongoDB History Modal */}
      {showHistory && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-6">
          <div className="w-full max-w-3xl max-h-[85vh] bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <h2 className="text-lg font-bold text-white">
                  Proctoring Session Reports
                </h2>
                <span
                  className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                    dbConnected
                      ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-300'
                      : 'bg-amber-950/60 border-amber-500/50 text-amber-300'
                  }`}
                >
                  <Database className="w-3 h-3" />
                  {dbConnected ? 'MongoDB Connected' : 'In-Memory Fallback'}
                </span>
              </div>
              <button
                onClick={() => {
                  setShowHistory(false);
                  setLatestSummary(null);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {latestSummary && (
                <div className="p-4 rounded-xl bg-blue-950/40 border border-blue-500/40">
                  <div className="text-xs uppercase tracking-wider text-blue-300 font-semibold mb-1">
                    Session Just Completed
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-semibold text-white">
                        {latestSummary.videoName}
                      </p>
                      <p className="text-xs text-slate-300 mt-0.5">
                        Duration: {formatDuration(latestSummary.durationSec)} ·
                        Distractions: {latestSummary.distractionCount}
                      </p>
                    </div>
                    <div className="text-3xl font-mono font-bold text-emerald-400">
                      {latestSummary.focusScore}%
                    </div>
                  </div>
                </div>
              )}

              {sessions.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-sm">
                  No saved sessions yet. Play a video and click{' '}
                  <span className="text-amber-300 font-medium">End & Save</span>{' '}
                  to record your first report.
                </div>
              ) : (
                sessions.map((session) => (
                  <div
                    key={session._id}
                    className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="font-semibold text-white text-sm">
                          {session.videoName}
                        </h3>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {new Date(session.startedAt).toLocaleString()} ·
                          Duration: {formatDuration(session.durationSec)} ·
                          Alerts: {session.distractionCount}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span
                          className={`text-lg font-mono font-bold ${
                            session.focusScore >= 80
                              ? 'text-emerald-400'
                              : session.focusScore >= 50
                              ? 'text-amber-400'
                              : 'text-red-400'
                          }`}
                        >
                          {session.focusScore}%
                        </span>
                        <button
                          onClick={() => deleteSession(session._id)}
                          title="Delete session"
                          className="p-1.5 rounded-lg hover:bg-red-950/60 text-slate-500 hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {session.events && session.events.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800/80">
                        {session.events.slice(0, 6).map((ev, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded bg-red-950/50 border border-red-500/30 text-[11px] text-red-200 font-mono"
                          >
                            {new Date(ev.timestamp).toLocaleTimeString()} ·{' '}
                            {REASON_LABELS[ev.reason] || ev.reason}
                          </span>
                        ))}
                        {session.events.length > 6 && (
                          <span className="text-[11px] text-slate-400 self-center">
                            +{session.events.length - 6} more
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}