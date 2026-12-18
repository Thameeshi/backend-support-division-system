const { Strategy: JwtStrategy, ExtractJwt } = require('passport-jwt');
const config = require('./config');
const { User, tokenTypes } = require('../models');

const jwtOptions = {
  secretOrKey: config.jwt.secret,
  jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
};

const jwtVerify = async (payload, done) => {
  try {
    // Enforce AUTH-08: reject refresh/reset tokens used as Bearer access tokens
    if (payload.type !== tokenTypes.ACCESS) {
      return done(null, false);
    }
    const user = await User.findById(payload.sub);
    if (!user || user.deletedAt || !user.isActive) {
      return done(null, false);
    }
    done(null, user);
  } catch (error) {
    done(error, false);
  }
};

const jwtStrategy = new JwtStrategy(jwtOptions, jwtVerify);

module.exports = { jwtStrategy };
