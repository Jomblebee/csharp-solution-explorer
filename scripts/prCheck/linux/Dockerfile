# The Linux of `npm run pr:check -- linux`: as close to GitHub's ubuntu-latest as a container of the
# host's own architecture gets. The versions of .NET and Node.js are passed in (integration.yml and
# .nvmrc hold them); only the Ubuntu release is named here. When ubuntu-latest moves on, follow it.

ARG DOTNET_CHANNEL
FROM mcr.microsoft.com/dotnet/sdk:${DOTNET_CHANNEL}-resolute

# What the runner image brings: the libraries VS Code (Electron) needs, gio (libglib2.0-bin) for the
# trash, a virtual display, git, ps.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates curl git procps xz-utils xvfb xauth dbus fonts-dejavu-core \
    libasound2t64 libatk-bridge2.0-0t64 libatk1.0-0t64 libcups2t64 libdrm2 libgbm1 libglib2.0-bin libgtk-3-0t64 \
    libnotify4 libnss3 libsecret-1-0 libxkbfile1 libxss1 \
  && rm -rf /var/lib/apt/lists/*

ARG NODE_MAJOR
RUN set -eu; \
  base="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"; \
  arch="$(dpkg --print-architecture | sed 's/amd64/x64/')"; \
  cd /tmp; \
  curl -fsSLO "$base/SHASUMS256.txt"; \
  file="$(grep -o "node-v[0-9.]*-linux-$arch.tar.xz" SHASUMS256.txt)"; \
  curl -fsSLO "$base/$file"; \
  grep " $file\$" SHASUMS256.txt | sha256sum -c -; \
  tar -xJf "$file" -C /usr/local --strip-components=1 --no-same-owner --exclude='*/include' --exclude='*/share'; \
  rm "$file" SHASUMS256.txt; \
  node --version

# Not root: Electron, the trash and file permissions behave as for a user. On a Linux host it has the
# user's own id, so that the reports belong to them.
ARG RUNNER_UID
RUN useradd --no-create-home --uid "${RUNNER_UID}" runner
USER runner
COPY run.sh /usr/local/bin/run-checks
