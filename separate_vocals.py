import argparse
import os
import wave
from pathlib import Path

import torch
import torchaudio
from torchaudio.pipelines import HDEMUCS_HIGH_MUSDB


def parse_args():
    parser = argparse.ArgumentParser(description="Separate vocals from a WAV file with HDemucs.")
    parser.add_argument("--input", required=True, help="Path to input WAV file.")
    parser.add_argument("--output", required=True, help="Path to output vocal WAV file.")
    parser.add_argument(
        "--music-level",
        type=float,
        default=0.0,
        help="How much accompaniment to mix back in. Range 0.0 to 1.0.",
    )
    parser.add_argument(
        "--torch-home",
        default="",
        help="Optional TORCH_HOME directory for model cache.",
    )
    parser.add_argument(
        "--chunk-seconds",
        type=float,
        default=12.0,
        help="Chunk length in seconds.",
    )
    parser.add_argument(
        "--overlap-seconds",
        type=float,
        default=1.5,
        help="Chunk overlap in seconds.",
    )
    return parser.parse_args()


def load_model(torch_home: str):
    if torch_home:
        os.environ["TORCH_HOME"] = torch_home

    bundle = HDEMUCS_HIGH_MUSDB
    model = bundle.get_model()
    model.eval()
    return bundle, model


def prepare_waveform(input_path: str, target_sr: int):
    with wave.open(input_path, "rb") as wav_file:
        sample_rate = wav_file.getframerate()
        channels = wav_file.getnchannels()
        sample_width = wav_file.getsampwidth()
        frame_count = wav_file.getnframes()
        raw = wav_file.readframes(frame_count)

    if sample_width != 2:
        raise ValueError("Only 16-bit PCM WAV input is supported.")

    waveform = torch.frombuffer(bytearray(raw), dtype=torch.int16).clone()
    waveform = waveform.view(-1, channels).transpose(0, 1).to(torch.float32) / 32768.0

    if waveform.shape[0] == 1:
        waveform = waveform.repeat(2, 1)
    elif waveform.shape[0] > 2:
        waveform = waveform[:2]

    if sample_rate != target_sr:
        waveform = torchaudio.functional.resample(waveform, sample_rate, target_sr)

    return waveform, target_sr


def separate_chunks(model, waveform, sample_rate, chunk_seconds, overlap_seconds):
    chunk_frames = max(int(chunk_seconds * sample_rate), sample_rate * 6)
    overlap_frames = max(int(overlap_seconds * sample_rate), sample_rate // 2)
    step_frames = max(chunk_frames - overlap_frames, sample_rate)
    total_frames = waveform.shape[1]

    vocals_sum = torch.zeros((waveform.shape[0], total_frames), dtype=torch.float32)
    accompaniment_sum = torch.zeros((waveform.shape[0], total_frames), dtype=torch.float32)
    weights = torch.zeros(total_frames, dtype=torch.float32)

    source_names = getattr(model, "sources", ["drums", "bass", "other", "vocals"])
    vocal_index = source_names.index("vocals")

    for start in range(0, total_frames, step_frames):
        end = min(start + chunk_frames, total_frames)
        chunk = waveform[:, start:end]
        actual_frames = chunk.shape[1]

        if actual_frames < chunk_frames:
            pad = torch.zeros((chunk.shape[0], chunk_frames - actual_frames), dtype=chunk.dtype)
            chunk = torch.cat([chunk, pad], dim=1)

        with torch.inference_mode():
            separated = model(chunk.unsqueeze(0))[0]

        vocals = separated[vocal_index, :, :actual_frames].cpu()
        accompaniment = separated[:, :, :actual_frames].sum(dim=0).cpu() - vocals
        vocals_sum[:, start:end] += vocals
        accompaniment_sum[:, start:end] += accompaniment
        weights[start:end] += 1.0

    weights = torch.clamp(weights, min=1.0)
    return vocals_sum / weights.unsqueeze(0), accompaniment_sum / weights.unsqueeze(0)


def main():
    args = parse_args()
    bundle, model = load_model(args.torch_home)
    waveform, sample_rate = prepare_waveform(args.input, bundle.sample_rate)
    vocals, accompaniment = separate_chunks(
        model,
        waveform,
        sample_rate,
        args.chunk_seconds,
        args.overlap_seconds,
    )
    music_level = max(0.0, min(1.0, args.music_level))
    mixed = vocals + accompaniment * music_level

    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    mixed = torch.clamp(mixed, -1.0, 1.0)
    pcm = (mixed * 32767.0).round().to(torch.int16).transpose(0, 1).contiguous().numpy()
    with wave.open(str(output_path), "wb") as wav_file:
        wav_file.setnchannels(mixed.shape[0])
        wav_file.setsampwidth(2)
        wav_file.setframerate(sample_rate)
        wav_file.writeframes(pcm.tobytes())
    print("saved", output_path)


if __name__ == "__main__":
    main()
