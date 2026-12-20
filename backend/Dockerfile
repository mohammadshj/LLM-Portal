# syntax=docker/dockerfile:1
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
ARG INSTALL_LOCAL_TOKENIZERS=0
RUN --mount=type=secret,id=proxy_ca \
    --mount=type=bind,source=backend/requirements.txt,target=/tmp/requirements.txt \
    set -e; \
    if [ -f /run/secrets/proxy_ca ]; then export PIP_CERT=/run/secrets/proxy_ca; fi; \
    pip install --no-cache-dir -r /tmp/requirements.txt; \
    if [ "$INSTALL_LOCAL_TOKENIZERS" = "1" ]; then pip install --no-cache-dir tokenizers==0.22.2; fi; \
    useradd --create-home portal; \
    install -d -o portal -g portal -m 755 /app/staticfiles; \
    install -d -o portal -g portal -m 700 /app/private-media
COPY --chown=portal:portal backend/ /app/
COPY --chown=portal:portal frontend/public/brand/ /app/brand/
WORKDIR /app
USER portal
CMD ["uvicorn", "config.asgi:application", "--host", "0.0.0.0", "--port", "8000", "--workers", "2", "--timeout-graceful-shutdown", "25"]
