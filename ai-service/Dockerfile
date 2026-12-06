FROM python:3.12-slim

WORKDIR /app

# Runtime requirements only. INSTALL_DEV=true (set by docker-compose.yml for local development)
# also installs the test tools, so `python -m pytest` works in the local container. The
# production image (Railway) leaves it false.
ARG INSTALL_DEV=false
COPY requirements.txt requirements-dev.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
    && if [ "$INSTALL_DEV" = "true" ]; then pip install --no-cache-dir -r requirements-dev.txt; fi

COPY . .

RUN useradd --create-home appuser
USER appuser

EXPOSE 5000

# BIND: the address to listen on (default 0.0.0.0; [::] for an IPv6 private network such as
# Railway's). PORT: set by the host (default 5000). exec: gunicorn gets SIGTERM directly.
CMD ["sh", "-c", "exec gunicorn --bind \"${BIND:-0.0.0.0}:${PORT:-5000}\" --workers 2 --threads 4 --timeout 30 --graceful-timeout 10 'app:create_app()'"]
