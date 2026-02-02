
import { GoogleGenAI, Modality, Type } from "@google/genai";
import { Sentence } from "../types";

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

/**
 * Intelligent splitting of text into sentences with translation using Gemini
 */
export async function processArticle(text: string): Promise<{ sentences: Sentence[], title: string }> {
  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: `Analyze the following English text and:
1. Provide a concise title.
2. Split it into natural, complete sentences suitable for repetition study.
3. Translate each sentence into Korean.

Text: ${text}`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          sentences: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                original: { type: Type.STRING },
                translated: { type: Type.STRING }
              },
              required: ["original", "translated"]
            }
          }
        },
        required: ["title", "sentences"]
      }
    }
  });

  const data = JSON.parse(response.text);
  return {
    title: data.title,
    sentences: data.sentences.map((s: any, index: number) => ({
      id: `s-${Date.now()}-${index}`,
      original: s.original,
      translated: s.translated
    }))
  };
}

/**
 * Generate audio for a sentence using Gemini TTS
 */
export async function generateTTS(text: string, voiceName: string = 'Kore'): Promise<string> {
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash-preview-tts",
    contents: [{ parts: [{ text: `Say clearly: ${text}` }] }],
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  });

  const audioData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!audioData) throw new Error("Failed to generate audio");
  return audioData;
}

/**
 * Audio Decoding Utilities (as per instructions)
 */
export function decodeBase64(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number = 24000,
  numChannels: number = 1
): Promise<AudioBuffer> {
  // Safe Int16 conversion from Uint8Array
  const bufferCopy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const dataInt16 = new Int16Array(bufferCopy);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}
