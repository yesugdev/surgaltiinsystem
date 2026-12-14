const { User, Class } = require('../models');
const { isCodingStaff } = require('../access');
const { cpAccess } = require('../cp');
const { basicsAccess } = require('../basics');

/** Сессээс хэрэглэгчийг ачаалж, идэвхгүй болсон бол гаргана */
async function loadUser(req, res, next) {
  res.locals.user = null;
  res.locals.currentPath = req.path;
  res.locals.flash = req.session?.flash || null;
  if (req.session) delete req.session.flash;

  const id = req.session?.userId;
  if (id) {
    const user = await User.findById(id).select('-passwordHash').lean();
    if (user && user.active) {
      req.user = user;
      res.locals.user = user;
      res.locals.canUseAI = user.role === 'admin' || (user.role === 'teacher' && user.aiEnabled === true);
      // Өрсөлдөөнт Coding: админ ба мэдээлэл зүйн багш удирдана; сурагч — админ ангид нь нээсэн бол оролцоно
      user.codingStaff = await isCodingStaff(user);
      user.codingPlayer = user.role === 'student' && !!user.classIds?.length && !!(await Class.exists({ _id: { $in: user.classIds }, codingEnabled: true }));
      res.locals.canCoding = user.codingPlayer || user.codingStaff;
      res.locals.canCp = cpAccess(user);
      // Програмчлалын суурь: ангид нь дор хаяж нэг хичээл нээгдсэн сурагч, мэдээлэл зүйн багш
      user.basicsAccess = await basicsAccess(user);
      res.locals.canBasics = user.basicsAccess;
      // 🪙 Цэсний зоосны үлдэгдэл — сурагчид; 1 минут сессэд хадгална (худалдан авалтын дараа шинэчлэгдэнэ)
      if (user.role === 'student') res.locals.coinBalance = await coinBalance(req, user);
    } else {
      delete req.session.userId;
    }
  }
  next();
}

const COIN_TTL = 60 * 1000;
async function coinBalance(req, user) {
  const c = req.session.coins;
  if (c && c.at > Date.now() - COIN_TTL && c.spent === (user.coinsSpent || 0)) return c.balance;
  try {
    const { balance } = await require('../contests').wallet(user);
    req.session.coins = { balance, spent: user.coinsSpent || 0, at: Date.now() };
    return balance;
  } catch (e) {
    return c ? c.balance : null;
  }
}

/** Зоос олгосон/зарцуулсан даруйд цэсний үлдэгдлийг дахин тооцуулна */
function refreshCoins(req) {
  if (req.session) delete req.session.coins;
}

function flash(req, type, message) {
  req.session.flash = { type, message };
}

/** Нэвтэрсэн, заасан эрхтэй хэрэглэгч л нэвтрэх. Эрх заагаагүй бол зөвхөн нэвтэрсэн байхыг шаардана. */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.redirect('/login');
    if (roles.length && !roles.includes(req.user.role)) {
      return res.status(403).render('error', {
        title: 'Хандах эрхгүй',
        message: 'Танд энэ хуудсанд хандах эрх байхгүй.',
      });
    }
    next();
  };
}

function homeFor(role) {
  if (role === 'admin') return '/admin';
  if (role === 'teacher') return '/exams';
  return '/learn'; // сурагч: хамгийн түрүүнд хичээл
}

module.exports = { loadUser, flash, requireRole, homeFor, refreshCoins };
