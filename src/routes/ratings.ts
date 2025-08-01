import { Router } from 'express';
import { 
  getRatings,
  getRating,
  createRating,
  updateRating,
  deleteRating,
  getUserRatings,
  getProjectRatings,
  getRatingStats
} from '../controllers/ratingsController';
import { isAuth } from '../middleware/auth';

const router = Router();

// Get all ratings (with filters)
router.get('/', getRatings);

// Get specific rating
router.get('/:ratingId', getRating);

// Create new rating
router.post('/', isAuth, createRating);

// Update rating
router.put('/:ratingId', isAuth, updateRating);

// Delete rating
router.delete('/:ratingId', isAuth, deleteRating);

// Get user's ratings
router.get('/user/:userId', getUserRatings);

// Get project's ratings
router.get('/project/:projectId', getProjectRatings);

// Get user's rating statistics
router.get('/user/:userId/stats', getRatingStats);

export default router;