# Static ffmpeg build, pinned by digest: Docker refuses any content that does not match it
FROM mwader/static-ffmpeg:9.1@sha256:dd09509d8c2152bfa601c8c20e3dd166bde906d37951b9f7e8bbd922267f5ac9 AS ffmpeg

FROM public.ecr.aws/lambda/python:3.12

# 1. FFmpeg
COPY --from=ffmpeg /ffmpeg /usr/local/bin/ffmpeg

# 2. Set Environment Variables
# Crucial: Redirect Whisper to look for models in a folder we control, not /root/.cache
ENV XDG_CACHE_HOME=${LAMBDA_TASK_ROOT}/cache

# 3. Install Torch (CPU version) explicitly first
RUN pip install torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu --no-cache-dir

# 4. Install remaining requirements
COPY requirements.txt .
RUN pip install -r requirements.txt --no-cache-dir

# 5. Pre-download the model into the Task Root
# This ensures the model is physically present in /var/task/cache/whisper where the runtime can read it
RUN mkdir -p ${LAMBDA_TASK_ROOT}/cache && \
    python -c "import whisper; whisper.load_model('base')"

# 6. Copy Function Code
COPY lambda_function.py ${LAMBDA_TASK_ROOT}/

CMD [ "lambda_function.lambda_handler" ]