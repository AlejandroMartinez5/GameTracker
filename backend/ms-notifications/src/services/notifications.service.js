const repository = require("../repositories/notifications.repository");
const crypto = require("node:crypto");
const { getPaginationParams, buildPaginationMeta } = require("../utils/pagination.util");

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const authId = (value, field = "authId") => {
  const normalized = value?.trim();
  if (!normalized) fail(`${field} es obligatorio`);
  return normalized;
};
const id = (value) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) fail("notificationId debe ser un entero mayor a 0");
  return parsed;
};
const text = (value, field, max) => {
  const normalized = value?.trim();
  if (!normalized) fail(`${field} es obligatorio`);
  if (normalized.length > max) fail(`${field} no puede exceder ${max} caracteres`);
  return normalized;
};

const optionalEventId = (value) => {
  if (value === undefined || value === null || value === "") return null;
  return text(value, "eventId", 255);
};

const metadata = (value) => {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) fail("metadata debe ser un objeto JSON");
  return value;
};

const createNotification = async (data = {}) => repository.create({
  recipientAuthId: authId(data.recipientAuthId, "recipientAuthId"),
  actorAuthId: data.actorAuthId ? authId(data.actorAuthId, "actorAuthId") : null,
  type: text(data.type, "type", 80),
  title: text(data.title, "title", 140),
  body: text(data.body, "body", 1000),
  metadata: metadata(data.metadata),
  eventId: optionalEventId(data.eventId)
});

const normalizeFilters = (query = {}) => {
  const status = query.status || "all";
  if (!["all", "read", "unread"].includes(status)) fail("status debe ser all, read o unread");
  return { status, type: query.type?.trim() || null };
};

const getNotifications = async (userId, query = {}) => {
  const user = authId(userId);
  const filters = normalizeFilters(query);
  const pagination = getPaginationParams(query);
  const total = await repository.countByRecipient(user, filters);
  const data = await repository.findByRecipient(user, filters, pagination);
  return { data, pagination: buildPaginationMeta({ ...pagination, total }) };
};

const getUnreadCount = async (userId) => ({ unreadCount: await repository.countUnread(authId(userId)) });

const markAsRead = async (userId, notificationId) => {
  const notification = await repository.markAsRead(id(notificationId), authId(userId));
  if (!notification) fail("Notificación no encontrada", 404);
  return notification;
};

const markAllAsRead = async (userId) => {
  const notifications = await repository.markAllAsRead(authId(userId));
  return { updated: notifications.length, notifications };
};

const deleteNotification = async (userId, notificationId) => {
  const notification = await repository.remove(id(notificationId), authId(userId));
  if (!notification) fail("Notificación no encontrada", 404);
  return notification;
};

const createEventNotification = async (payload) => {
  if (!payload?.recipientAuthId) return null;
  return createNotification(payload);
};

const getAllAuthIds = async (token) => {
  const baseUrl = process.env.AUTH_SERVICE_URL;
  if (!baseUrl) fail("AUTH_SERVICE_URL no configurado", 500);
  const response = await fetch(`${baseUrl}/admin/users/ids`, {
    headers: { authorization: `Bearer ${token}` }
  });
  if (!response.ok) fail("No se pudo obtener la lista de usuarios", 502);
  const result = await response.json();
  return Array.isArray(result.data) ? result.data : [];
};

const broadcastNotification = async (data = {}, token) => {
  const notificationData = {
    actorAuthId: authId(data.actorAuthId, "actorAuthId"),
    type: text(data.type, "type", 80),
    title: text(data.title, "title", 140),
    body: text(data.body, "body", 1000),
    metadata: metadata(data.metadata)
  };
  const recipients = await getAllAuthIds(token);
  const broadcastId = crypto.randomUUID();
  const notifications = recipients.map(recipientAuthId => ({
    ...notificationData,
    recipientAuthId: authId(recipientAuthId, "recipientAuthId"),
    eventId: `${broadcastId}:${recipientAuthId}`
  }));
  let created = 0;
  for (let index = 0; index < notifications.length; index += 500) {
    created += await repository.createMany(notifications.slice(index, index + 500));
  }
  return { created, recipients: recipients.length };
};

module.exports = { createNotification, createEventNotification, broadcastNotification, getNotifications, getUnreadCount, markAsRead, markAllAsRead, deleteNotification };

