import NotificationTemplate from "./notificationTemplate.model.js";
import ApiError from "../../shared/ApiError.js";

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const createTemplate = (payload, userId) => NotificationTemplate.create({ ...payload, createdBy: userId });

export const listTemplates = async ({ page, limit, search, type, status }) => {
  const filter = { isDeleted: false };
  if (type) filter.type = type;
  if (status) filter.status = status;
  if (search) filter.name = new RegExp(escapeRegex(search), "i");

  const [data, total] = await Promise.all([
    NotificationTemplate.find(filter).sort("name").skip((page - 1) * limit).limit(limit),
    NotificationTemplate.countDocuments(filter),
  ]);
  return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

export const getTemplateById = async (id) => {
  const template = await NotificationTemplate.findOne({ _id: id, isDeleted: false });
  if (!template) throw ApiError.notFound("Template not found.");
  return template;
};

export const updateTemplate = async (id, updates) => {
  const template = await getTemplateById(id);
  Object.assign(template, updates);
  await template.save();
  return template;
};

export const deleteTemplate = async (id) => {
  const template = await getTemplateById(id);
  template.isDeleted = true;
  template.status = "INACTIVE";
  await template.save();
};
