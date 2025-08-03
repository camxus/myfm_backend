import Joi from 'joi';

export const createRatingSchema = Joi.object({
  target_id: Joi.string().required(),
  rating_type: Joi.string().required(),
  project_rating: Joi.number().min(1).max(5).required(),
  track_ratings: Joi.array()
    .items(
      Joi.object({
        track_id: Joi.string().required(),
        rating: Joi.number().min(1).max(5).required(),
      })
    )
    .optional(),
});

export const updateRatingSchema = Joi.object({
  project_rating: Joi.number().min(1).max(5).required(),
  track_ratings: Joi.array()
    .items(
      Joi.object({
        track_id: Joi.string().required(),
        rating: Joi.number().min(1).max(5).required(),
      })
    )
    .optional(),
});
