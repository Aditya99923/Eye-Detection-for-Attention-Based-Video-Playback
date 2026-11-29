const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const axios = require('axios');
const cors = require('cors');
const mongoose = require('mongoose');

const app = express();
app.use(cors());
app.use(express.json());
const server = http.createServer(app);

const ML_BASE_URL = 'http://127.0.0.1:8000';
const MONGO_URI =
  process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/attention_proctoring';

const distractionEventSchema = new mongoose.Schema(
  {
    timestamp: { type: Date, default: Date.now },
    reason: { type: String, required: true },
    ear: { type: Number, default: 0 },
    yaw: { type: Number, default: 0 },
    pitch: { type: Number, default: 0 },
  },
  { _id: false }
);

const sessionSchema = new mongoose.Schema({
  videoName: { type: String, default: 'Untitled Video' },
  startedAt: { type: Date, required: true },
  endedAt: { type: Date, required: true },
  durationSec: { type: Number, default: 0 },
  totalFrames: { type: Number, default: 0 },
  focusedFrames: { type: Number, default: 0 },
  distractedFrames: { type: Number, default: 0 },
  focusScore: { type: Number, default: 100 },
  distractionCount: { type: Number, default: 0 },
  events: [distractionEventSchema],
});

const Session = mongoose.model('Session', sessionSchema);

let dbConnected = false;
const memorySessions = [];

mongoose
  .connect(MONGO_URI, { serverSelectionTimeoutMS: 4000 })
  .then(() => {
    dbConnected = true;
    console.log('MongoDB connected:', MONGO_URI);
  })
  .catch((err) => {
    dbConnected = false;
    console.warn(
      'MongoDB unavailable — running with in-memory session fallback:',
      err.message
    );
  });

mongoose.connection.on('disconnected', () => {
  dbConnected = false;
});

mongoose.connection.on('connected', () => {
  dbConnected = true;
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', dbConnected });
});

app.get('/api/sessions', async (req, res) => {
  try {
    if (dbConnected) {
      const sessions = await Session.find().sort({ startedAt: -1 }).limit(20);
      return res.json({ dbConnected: true, sessions });
    }
    return res.json({ dbConnected: false, sessions: memorySessions });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load sessions' });
  }
});

app.delete('/api/sessions/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (dbConnected) {
      await Session.findByIdAndDelete(id);
    } else {
      const idx = memorySessions.findIndex((s) => s._id === id);
      if (idx !== -1) memorySessions.splice(idx, 1);
    }
    res.json({ deleted: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete session' });
  }
});

const io = new Server(server, {
  cors: { origin: '*' },
});

io.on('connection', (socket) => {
  console.log('Frontend React UI connected:', socket.id);

  let isProcessing = false;
  let lastStatus = 'focused';
  let activeSession = null;

  const persistActiveSession = async () => {
    if (!activeSession || activeSession.totalFrames === 0 || activeSession.saved) {
      return null;
    }

    activeSession.saved = true;
    const endedAt = new Date();
    const durationSec = Math.max(
      1,
      Math.round((endedAt.getTime() - activeSession.startedAt.getTime()) / 1000)
    );
    const focusScore = Math.round(
      (activeSession.focusedFrames / activeSession.totalFrames) * 100
    );

    const payload = {
      videoName: activeSession.videoName,
      startedAt: activeSession.startedAt,
      endedAt,
      durationSec,
      totalFrames: activeSession.totalFrames,
      focusedFrames: activeSession.focusedFrames,
      distractedFrames: activeSession.distractedFrames,
      focusScore,
      distractionCount: activeSession.distractionCount,
      events: activeSession.events,
    };

    try {
      if (dbConnected) {
        const doc = await Session.create(payload);
        return doc.toObject();
      }
      const fallbackDoc = { _id: `mem-${Date.now()}`, ...payload };
      memorySessions.unshift(fallbackDoc);
      return fallbackDoc;
    } catch (error) {
      console.error('Error saving session:', error.message);
      return null;
    }
  };

  socket.on('start_session', async (data) => {
    if (activeSession && !activeSession.saved) {
      await persistActiveSession();
    }
    lastStatus = 'focused';
    activeSession = {
      videoName: data?.videoName || 'Untitled Video',
      startedAt: new Date(),
      totalFrames: 0,
      focusedFrames: 0,
      distractedFrames: 0,
      distractionCount: 0,
      events: [],
      saved: false,
    };
  });

  socket.on('end_session', async () => {
    const savedDoc = await persistActiveSession();
    activeSession = null;
    if (savedDoc) {
      socket.emit('session_saved', savedDoc);
    }
  });

  socket.on('stream_frame', async (data) => {
    if (isProcessing || !data?.image) return;
    isProcessing = true;

    try {
      const response = await axios.post(
        `${ML_BASE_URL}/process-frame`,
        {
          image: data.image,
          session_id: socket.id,
        },
        { timeout: 3000 }
      );

      const telemetry = response.data;
      if (telemetry.status === 'error') {
        return;
      }

      let focusScore = 100;
      let distractionCount = 0;

      if (activeSession && !activeSession.saved && data.isTracking) {
        activeSession.totalFrames += 1;
        if (telemetry.status === 'focused') {
          activeSession.focusedFrames += 1;
        } else {
          activeSession.distractedFrames += 1;
        }
        focusScore = Math.round(
          (activeSession.focusedFrames / activeSession.totalFrames) * 100
        );
        distractionCount = activeSession.distractionCount;
      } else if (activeSession && activeSession.totalFrames > 0) {
        focusScore = Math.round(
          (activeSession.focusedFrames / activeSession.totalFrames) * 100
        );
        distractionCount = activeSession.distractionCount;
      }

      if (telemetry.status === 'distracted' && lastStatus !== 'distracted') {
        lastStatus = 'distracted';
        if (activeSession && !activeSession.saved && data.isTracking) {
          activeSession.distractionCount += 1;
          distractionCount = activeSession.distractionCount;
          activeSession.events.push({
            timestamp: new Date(),
            reason: telemetry.reason || 'distracted',
            ear: telemetry.ear || 0,
            yaw: telemetry.yaw || 0,
            pitch: telemetry.pitch || 0,
          });
        }
        socket.emit('pause_video', { ...telemetry, focusScore, distractionCount });
      } else if (telemetry.status === 'focused' && lastStatus === 'distracted') {
        lastStatus = 'focused';
        socket.emit('resume_video', { ...telemetry, focusScore, distractionCount });
      }

      socket.emit('telemetry_update', {
        ...telemetry,
        focusScore,
        distractionCount,
      });
    } catch (error) {
      // Ignore transient ML drops
    } finally {
      isProcessing = false;
    }
  });

  socket.on('reset_state', async () => {
    lastStatus = 'focused';
    try {
      await axios.post(`${ML_BASE_URL}/reset-state`, null, {
        params: { session_id: socket.id },
      });
    } catch (error) {
      // Ignore reset errors
    }
  });

  socket.on('disconnect', async () => {
    console.log('Frontend UI disconnected:', socket.id);
    await persistActiveSession();
    try {
      await axios.post(`${ML_BASE_URL}/reset-state`, null, {
        params: { session_id: socket.id },
      });
    } catch (error) {
      // Ignore cleanup errors
    }
  });
});

server.listen(5000, () => {
  console.log('Node.js WebSocket relay running on port 5000');
});