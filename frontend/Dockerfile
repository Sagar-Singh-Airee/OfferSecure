FROM node:22-alpine AS build
WORKDIR /app
COPY frontend/package*.json ./
RUN npm ci
COPY frontend ./
# VITE_API_BASE_URL is intentionally left unset here.
# The nginx reverse proxy keeps the browser same-origin, so the built JS
# uses an empty base URL and all API requests go through nginx → backend.
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
RUN npm run build

FROM nginx:1.27-alpine
# envsubst is included in nginx:alpine; it expands ${NGINX_API_UPSTREAM}
# in the config template at container start.
COPY frontend/nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
# nginx docker entrypoint runs envsubst automatically for /etc/nginx/templates/*.template
CMD ["nginx", "-g", "daemon off;"]
