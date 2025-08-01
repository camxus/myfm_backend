import { Router } from 'express';
import { 
  likeReview,
  unlikeReview,
  likeComment,
  unlikeComment,
  getReviewLikeStatus,
  getCommentLikeStatus
} from '../controllers/likesController';

const router = Router();

// Review likes
router.post('/review/:reviewId', likeReview);
router.delete('/review/:reviewId', unlikeReview);
router.get('/review/:reviewId/status', getReviewLikeStatus);

// Comment likes
router.post('/comment/:commentId', likeComment);
router.delete('/comment/:commentId', unlikeComment);
router.get('/comment/:commentId/status', getCommentLikeStatus);

export default router;