import { Router } from 'express';
import { 
  spotifyCallback,
  getSpotifyAuthUrl,
  disconnectSpotify,
  getSpotifyStatus,
  getCurrentlyPlaying,
  searchSpotify,
  getAlbum
} from '../controllers/spotifyController';

const router = Router();

// Spotify OAuth callback
router.get('/callback', spotifyCallback);

// Get Spotify authorization URL
router.get('/auth-url', getSpotifyAuthUrl);

// Disconnect Spotify account
router.delete('/disconnect', disconnectSpotify);

// Get Spotify connection status
router.get('/status', getSpotifyStatus);

// Get Spotify currently playing
router.get('/currently-playing/:userId', getCurrentlyPlaying);

// Search Spotify (tracks or artists)
router.get('/search', searchSpotify);
router.get('/albums/:id', getAlbum);

export default router;