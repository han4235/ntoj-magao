# 国内构建：Python/基础工具使用阿里云源；OCR 增量包用 Debian 官方源，避免 arm64 主索引超时。
FROM python:3.12-slim
WORKDIR /opt/ai-server

ARG APT_MIRROR=mirrors.aliyun.com
ARG PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/
ARG PIP_TRUSTED_HOST=mirrors.aliyun.com

RUN set -eux; \
    if [ -f /etc/apt/sources.list.d/debian.sources ]; then \
      sed -i "s|http://deb.debian.org/debian|http://${APT_MIRROR}/debian|g" /etc/apt/sources.list.d/debian.sources; \
      sed -i "s|http://security.debian.org/debian-security|http://${APT_MIRROR}/debian-security|g" /etc/apt/sources.list.d/debian.sources; \
    elif [ -f /etc/apt/sources.list ]; then \
      sed -i "s|deb.debian.org|${APT_MIRROR}|g; s|security.debian.org|${APT_MIRROR}|g" /etc/apt/sources.list; \
    fi; \
    apt-get update; \
    apt-get install -y --no-install-recommends g++; \
    rm -rf /var/lib/apt/lists/*

ENV PIP_INDEX_URL=${PIP_INDEX_URL} \
    PIP_TRUSTED_HOST=${PIP_TRUSTED_HOST}

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

ARG OCR_APT_MIRROR=deb.debian.org
RUN set -eux; \
    if [ -f /etc/apt/sources.list.d/debian.sources ]; then \
      sed -i "s|http://${APT_MIRROR}/debian|http://${OCR_APT_MIRROR}/debian|g; s|http://${APT_MIRROR}/debian-security|http://${OCR_APT_MIRROR}/debian-security|g" /etc/apt/sources.list.d/debian.sources; \
    elif [ -f /etc/apt/sources.list ]; then \
      sed -i "s|${APT_MIRROR}|${OCR_APT_MIRROR}|g" /etc/apt/sources.list; \
    fi; \
    apt-get update; \
    apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng tesseract-ocr-chi-sim; \
    rm -rf /var/lib/apt/lists/*

COPY app ./app
COPY ojimport ./ojimport
COPY ojimport_python ./ojimport_python
COPY python_work_import ./python_work_import
COPY python_turtle_import ./python_turtle_import
COPY solution ./solution
COPY solution_python ./solution_python
COPY solution_scratch ./solution_scratch

ENV JOB_DATA_DIR=/data/jobs
EXPOSE 8090
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8090"]
