import { Router } from 'express';
import { 
  getReviews, 
  getReview, 
  createReview, 
  updateReview, 
  deleteReview,
  getUserReviews, 
  getProjectReviews
} from '../controllers/reviewController';
import { isAuth } from '../middleware/auth';

const router = Router();

router.get('/', getReviews);
router.get('/user/:userId', getUserReviews);
router.get('/project/:userId', getProjectReviews);
router.get('/:reviewId', getReview);
router.post('/', isAuth, createReview);
router.put('/:reviewId', isAuth, updateReview);
router.delete('/:reviewId', isAuth, deleteReview);

export default router;