FROM node:22-bookworm-slim
WORKDIR /app
COPY server.mjs i18n.mjs app.js cloud-backup.mjs db-guard.mjs index.html download.html invite.html phone.html sw.js privacy.html manifest.webmanifest package.json* ./
COPY icons ./icons
COPY downloads ./downloads
RUN mkdir -p /var/data
ENV PORT=4173
ENV SAVDO_DATA_DIR=/var/data
EXPOSE 4173
# Mount a volume on /var/data so updates never delete the database
CMD ["node", "server.mjs"]
