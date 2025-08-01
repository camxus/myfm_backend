import Joi from 'joi';

export const createProjectSchema = Joi.object({
  title: Joi.string().min(1).max(200).required(),
  artist: Joi.string().min(1).max(100).required(),
  type: Joi.string().valid('single', 'ep', 'album', 'mixtape').required(),
  release_date: Joi.string().isoDate().required(),
  cover_image: Joi.string().uri().optional(),
  genre: Joi.string().max(50).optional(),
  description: Joi.string().max(1000).optional(),
  tracks: Joi.array().items(
    Joi.object({
      title: Joi.string().min(1).max(200).required(),
      duration: Joi.number().positive().optional(),
      track_number: Joi.number().positive().required(),
    })
  ).optional(),
});

export const updateProjectSchema = Joi.object({
  title: Joi.string().min(1).max(200).optional(),
  artist: Joi.string().min(1).max(100).optional(),
  type: Joi.string().valid('single', 'ep', 'album', 'mixtape').optional(),
  release_date: Joi.string().isoDate().optional(),
  cover_image: Joi.string().uri().optional(),
  genre: Joi.string().max(50).optional(),
  description: Joi.string().max(1000).optional(),
});