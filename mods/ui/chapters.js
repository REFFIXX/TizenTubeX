import { t } from 'i18next';

export function parseTimestamps(input) {
    if (!input || typeof input !== 'string') return [];
    var lines = input.trim().split('\n');
    var result = [];
    var timestampRegex = /^(\d+):(\d{2})(?::(\d{2}))?(?:\s+(.*))?$/;

    for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        var match = line.match(timestampRegex);
        if (!match) continue;

        var first = parseInt(match[1], 10);
        var second = parseInt(match[2], 10);
        var milliseconds;
        if (match[3] !== undefined) {
            var third = parseInt(match[3], 10);
            milliseconds = ((first * 3600) + (second * 60) + third) * 1000;
        } else {
            milliseconds = (first * 60 + second) * 1000;
        }
        result.push({ time: milliseconds, name: (match[4] || '').trim() });
    }
    return result;
}

function marker(title, start, duration, videoID, i) {
    return {
        title: {
            simpleText: title
        },
        startMillis: start,
        durationMillis: duration,
        thumbnailDetails: {
            thumbnails: [
                {
                    url: `https://i.ytimg.com/vi/${videoID}/hqdefault.jpg`,
                    width: 320,
                    height: 180
                }
            ]
        },
        onActive: {
            innertubeCommand: {
                clickTrackingParams: null,
                entityUpdateCommand: {
                    entityBatchUpdate: {
                        mutations: [
                            {
                                entityKey: `${videoID}${start}${duration}`,
                                type: 'ENTITY_MUTATION_TYPE_REPLACE',
                                payload: {
                                    markersEngagementPanelSyncEntity: {
                                        key: `${videoID}${start}${duration}`,
                                        panelId: 'engagement-panel-macro-markers-description-chapters',
                                        activeItemIndex: i,
                                        syncEnabled: true
                                    }
                                }
                            }
                        ]
                    }
                }
            }
        }
    }
}

function markerEntity(videoID, markers) {
    return {
        entityKey: `${videoID}-key`,
        type: 'ENTITY_MUTATION_TYPE_REPLACE',
        payload: {
            macroMarkersListEntity: {
                key: `${videoID}-key`,
                externalVideoId: videoID,
                markersList: {
                    markerType: 'MARKER_TYPE_CHAPTERS',
                    markers: markers,
                    headerTitle: {
                        runs: [
                            {
                                text: t('player.chapters.title')
                            }
                        ]
                    },
                    onTap: {
                        innertubeCommand: {
                            clickTrackingParams: null,
                            changeEngagementPanelVisibilityAction: {
                                targetId: 'engagement-panel-macro-markers-description-chapters',
                                visibility: 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED'
                            }
                        }
                    },
                    markersEdu: {
                        enterNudgeText: {
                            runs: [
                                {
                                    text: t('player.chapters.enterNudge')
                                }
                            ]
                        },
                        enterNudgeA11yText: t('player.chapters.enterNudge'),
                        navNudgeText: {
                            runs: [
                                {
                                    text: t('player.chapters.navNudge')
                                }
                            ]
                        },
                        navNudgeA11yText: t('player.chapters.navNudgeA11y')
                    },
                    loggingDirectives: {
                        trackingParams: null,
                        enableDisplayloggerExperiment: true
                    }
                }
            }
        }
    }
}

export default function Chapters(video) {
    const videoID = video.contents.singleColumnWatchNextResults.results.results.contents[0].itemSectionRenderer.contents[0].videoMetadataRenderer.videoId;
    const description = video.contents.singleColumnWatchNextResults.results.results.contents[0].itemSectionRenderer.contents[0].videoMetadataRenderer.description;
    const videoDescription = Array.isArray(description?.runs)
        ? description.runs.map((run) => run?.text || '').join('')
        : (description?.simpleText || '');
    const chapters = parseTimestamps(videoDescription);
    const videoDuration = document.getElementsByTagName('video')[0].duration * 1000;
    let markers = [];

    for (let i = 0; i < chapters.length; i++) {
        const chapter = chapters[i];
        const nextChapter = chapters[i + 1];
        const duration = nextChapter ? nextChapter.time - chapter.time : videoDuration - chapter.time;
        markers.push(marker(chapter.name, String(chapter.time), String(duration), videoID, i));
    }

    const markerEntityData = markerEntity(videoID, markers);
    return markerEntityData;
}