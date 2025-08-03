import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import artistsRoutes from './routes/artists';
import authRoutes from './routes/auth';
import musicRoutes from './routes/music';
import reviewRoutes from './routes/reviews';
import ratingsRoutes from './routes/ratings';
import followRoutes from './routes/follows';
import profileRoutes from './routes/profile';
import diaryRoutes from './routes/diary';
import likesRoutes from './routes/likes';
import commentsRoutes from './routes/comments';
import sharesRoutes from './routes/shares';
import spotifyRoutes from './routes/spotify';
import friendsRoutes from './routes/friends';
import notificationRoutes from './routes/notificaitons';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true,
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Mount routes
app.use('/api/artists', artistsRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/projects', musicRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/ratings', ratingsRoutes);
app.use('/api/follows', followRoutes);
app.use('/api/profiles', profileRoutes);
app.use('/api/diary', diaryRoutes);
app.use('/api/likes', likesRoutes);
app.use('/api/comments', commentsRoutes);
app.use('/api/shares', sharesRoutes);
app.use('/api/spotify', spotifyRoutes);
app.use('/api/friends', friendsRoutes);
app.use('/api/notifications', notificationRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    timestamp: new Date().toISOString(),
    service: 'myFm API'
  });
});

// Error handling middleware
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Error:', err);
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

app.listen(PORT, () => {
  console.log(`🎵 myFM API server running on port ${PORT}`);
  console.log(`📍 Health check: http://localhost:${PORT}/api/health`);
});

export default app;