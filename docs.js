const ref = (type) => ({ type });
const schema = (fields) => ({
  type: "object",
  required: Object.keys(fields),
  properties: fields,
});
const str = ref("string"),
  qty = ref("integer"),
  credentials = schema({ name: str, password: str });
const paths = {};
function route(path, method, title, body, secure = false, form = false) {
  const parameters = path.includes("{id}")
    ? [{ name: "id", in: "path", required: true, schema: str }]
    : [];
  if (path === "/products" && method === "get")
    for (const name of ["category", "page"])
      parameters.push({
        name,
        in: "query",
        schema: name === "page" ? qty : str,
      });
  const entry = {
    summary: title,
    parameters,
    security: secure ? [{ Bearer: [] }] : [],
    responses: {
      [method === "post" && path !== "/login" ? 201 : 200]: {
        description: "Success",
      },
      default: { description: "JSON error" },
    },
  };
  if (body)
    entry.requestBody = {
      required: true,
      content: {
        [form ? "multipart/form-data" : "application/json"]: { schema: body },
      },
    };
  (paths[path] ??= {})[method] = entry;
}
route(
  "/register",
  "post",
  "Register customer (8+ characters)",
  schema({ name: str, password: str, email: str }),
);
route("/login", "post", "Login and copy token to Authorize", credentials);
route(
  "/products",
  "post",
  "Admin • add PNG product",
  schema({
    name: str,
    category: str,
    qty,
    image: { type: "string", format: "binary" },
  }),
  true,
  true,
);
route("/products", "get", "Browse products");
route(
  "/products/{id}",
  "patch",
  "Admin update",
  schema({ name: str, category: str }),
  true,
);
route("/products/{id}", "get", "Live stock");
route("/products/{id}/image", "get", "PNG");
route(
  "/orders",
  "post",
  "Reserve basket",
  schema({ items: { type: "array", items: schema({ id: str, qty }) } }),
  true,
);
route("/orders", "get", "My orders", null, true);
route("/orders/{id}", "get", "Track order", null, true);
route(
  "/orders/{id}",
  "patch",
  "Admin • update",
  schema({ status: { type: "string", enum: ["approved", "shipped"] } }),
  true,
);
route("/live/admin", "get", "Admin order stream (SSE)", null, true);
route("/live/mine", "get", "Own order stream (SSE)", null, true);
module.exports = {
  openapi: "3.0.3",
  info: { title: "Campus Store", version: "1.0" },
  servers: [{ url: "/api/v1" }],
  components: {
    securitySchemes: {
      Bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },
  },
  paths,
};
