import validator, {
  PAYLOAD_VALIDATORS,
  hasRuleOptions,
} from "@blossm/validator";

import config from "./config.json" with { type: "json" };

// The same error a failed validator gives.
const invalid = ({ title, path }) =>
  validator.findError([
    {
      isValid: () => false,
      errors: [{ message: `This ${title} doesn't look right.`, path }],
    },
  ]);

// A rule is a validator's name, a one-item list of what each element is,
// either of those with options, or a map of an object's fields.
const ruleOf = (rule) =>
  hasRuleOptions(rule)
    ? rule
    : rule && typeof rule == "object" && !Array.isArray(rule)
      ? { type: "object", properties: rule }
      : { type: rule };

const allowed = ({ value, rule, context }) => {
  if (
    rule.is != undefined &&
    value !== (rule.is == "$network" && context ? context.network : rule.is)
  )
    return false;
  if (!rule.in) return true;
  return Array.isArray(value)
    ? value.every((item) => rule.in.includes(item))
    : rule.in.includes(value);
};

const check = ({ value, rule, title, path, context }) => {
  if (Array.isArray(rule.type)) {
    if (rule.type.length != 1)
      throw new Error(`The payload rule at ${path} must name one item type.`);
    if (!Array.isArray(value)) throw invalid({ title, path });
    const item = ruleOf(rule.type[0]);
    for (const element of value)
      check({
        value: element,
        rule: item,
        title: `${item.title || title} item`,
        path,
        context,
      });
  } else {
    if (!PAYLOAD_VALIDATORS.has(rule.type))
      throw new Error(
        `The payload rule at ${path} names an unsupported validator: ${JSON.stringify(rule.type)}.`,
      );
    const error = validator.findError([
      validator[rule.type](value, { title, path }),
    ]);
    if (error) throw error;
    for (const property in rule.properties)
      validate({
        value: value[property],
        rule: rule.properties[property],
        property,
        path,
        context,
      });
  }
  if (!allowed({ value, rule, context })) throw invalid({ title, path });
};

const validate = ({ value, rule, property, path, context }) => {
  rule = ruleOf(rule);
  if (value == undefined && (rule.optional || rule.default != undefined))
    return;
  check({
    value,
    rule,
    title: rule.title || property,
    path: `${path}.${property}`,
    context,
  });
};

export default (payload, { context } = {}) => {
  for (const property in config.payload)
    validate({
      value: payload[property],
      rule: config.payload[property],
      property,
      path: "payload",
      context,
    });
};
