const validate = (schema) => (req, res, next) => {
  try {
    req.body = schema.parse(req.body);
    next();
  } catch (error) {
    return res.status(400).json({
      error: 'Validation Error',
      details: error.errors ? error.errors.map((e) => ({ path: e.path.join('.'), message: e.message })) : error.message
    });
  }
};

module.exports = validate;
